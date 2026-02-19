import express from 'express';
import { google } from 'googleapis';
import path from 'path';
import { fileURLToPath } from 'url';
import { createPresentationTool } from './tools/createPresentation.js';
import { batchUpdatePresentationTool } from './tools/batchUpdatePresentation.js';
import { slides_v1 } from 'googleapis';
import { GoogleGenerativeAI } from '@google/generative-ai';

// Setup __dirname for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 8080;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Environment variables check
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REFRESH_TOKEN = process.env.GOOGLE_REFRESH_TOKEN;

if (!GEMINI_API_KEY) {
  console.warn('Warning: GEMINI_API_KEY is not set. Presentation generation will fail.');
}

if (!CLIENT_ID || !CLIENT_SECRET || !REFRESH_TOKEN) {
  console.warn('Warning: Google credentials not set. Slides API will fail.');
}

type GeminiSlide = { title: string; content: string };
type GeminiResponse = { title?: string; slides: GeminiSlide[] };

const callGemini = async (prompt: string, presentationId?: string): Promise<GeminiResponse> => {
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not configured');

  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: 'gemini-3-pro-preview' });

  let systemPrompt = '';
  if (presentationId) {
    systemPrompt = `
      You are a presentation assistant helping to modify an EXISTING Google Slides presentation.
      The user wants to add slides or content to the presentation with ID: ${presentationId}.

      Output purely valid JSON with no markdown formatting.
      Structure:
      {
        "slides": [
          {
            "title": "New Slide Title",
            "content": "New Slide content (bullet points or paragraph)",
            "layout": "TITLE_AND_BODY"
          }
        ]
      }
      Only generate the NEW slides requested by the user. Do not include a 'title' field for the presentation itself.
    `;
  } else {
    systemPrompt = `
      You are a presentation assistant. Create a new Google Slides presentation structure based on the user's request.
      Output purely valid JSON with no markdown formatting.
      Structure:
      {
        "title": "Presentation Title",
        "slides": [
          {
            "title": "Slide Title",
            "content": "Slide content (bullet points or paragraph)",
            "layout": "TITLE_AND_BODY"
          }
        ]
      }
      Make sure to include at least 3-5 slides if not specified.
    `;
  }

  try {
    const result = await model.generateContent(systemPrompt + '\n\nUser Request: ' + prompt);
    const text = result.response.text();

    if (!text) throw new Error('No content received from Gemini');

    // Clean up potential markdown code blocks
    const jsonStr = text
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();
    return JSON.parse(jsonStr);
  } catch (error: any) {
     console.error("Gemini SDK Error:", error);
     throw new Error(`Gemini SDK Error: ${error.message}`);
  }
};

app.get('/api/check-models', async (_req, res) => {
  try {
    if (!GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY not configured' });
      return;
    }
    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${GEMINI_API_KEY}`;
    const response = await fetch(apiUrl);

    if (!response.ok) {
      const err = await response.text();
      res.status(response.status).json({ error: err });
      return;
    }

    const data = await response.json();
    res.json(data);
  } catch (error: unknown) {
    console.error('Error fetching models:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: errorMessage });
  }
});

app.post('/api/analyze', async (req, res) => {
  try {
    const { prompt, presentationId } = req.body;
    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required' });
      return;
    }

    // Explicitly check for Google Credentials on every request to ensure environment is set up
    if (!CLIENT_ID || !CLIENT_SECRET || !REFRESH_TOKEN) {
      const missing = [];
      if (!CLIENT_ID) missing.push('GOOGLE_CLIENT_ID');
      if (!CLIENT_SECRET) missing.push('GOOGLE_CLIENT_SECRET');
      if (!REFRESH_TOKEN) missing.push('GOOGLE_REFRESH_TOKEN');

      console.error(`Missing Google Credentials: ${missing.join(', ')}`);
      res.status(500).json({ error: `Server configuration error: Missing credentials (${missing.join(', ')})` });
      return;
    }

    console.log(`Processing request: "${prompt}" (ID: ${presentationId || 'New'})`);

    // Initialize Google Slides Client for this request
    console.log('Initializing Google Slides client...');
    const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET);
    oauth2Client.setCredentials({
      refresh_token: REFRESH_TOKEN,
    });

    const slides = google.slides({
      version: 'v1',
      auth: oauth2Client,
    });

    // 1. Get structure from Gemini
    const geminiResponse = await callGemini(prompt, presentationId);

    let targetPresentationId = presentationId;
    let presentationTitle = geminiResponse.title || 'Updated Presentation';

    // 2. Create Presentation if needed
    if (!targetPresentationId) {
       console.log('Creating new presentation:', geminiResponse.title);
       const createResult = await createPresentationTool(slides, {
        title: geminiResponse.title || 'Untitled Presentation',
      });
      const createData = JSON.parse(createResult.content[0].text);
      targetPresentationId = createData.presentationId;
    }

    if (!targetPresentationId) throw new Error('Failed to determine presentation ID');

    // 3. Build Batch Updates for NEW slides
    // Note: We need unique object IDs to avoid collisions if adding to an existing deck.
    // We'll use a timestamp-based suffix.
    const uniqueSuffix = Date.now().toString().slice(-6);
    const requests: slides_v1.Schema$Request[] = [];

    geminiResponse.slides.forEach((slide: GeminiSlide, index: number) => {
      const slideId = `slide_${uniqueSuffix}_${index}`;
      const titleId = `title_${uniqueSuffix}_${index}`;
      const bodyId = `body_${uniqueSuffix}_${index}`;

      // Create Slide
      requests.push({
        createSlide: {
          objectId: slideId,
          slideLayoutReference: { predefinedLayout: 'BLANK' }
        },
      });

      // Add Title Box
      requests.push({
        createShape: {
          objectId: titleId,
          shapeType: 'TEXT_BOX',
          elementProperties: {
            pageObjectId: slideId,
            size: { height: { magnitude: 60, unit: 'PT' }, width: { magnitude: 600, unit: 'PT' } },
            transform: { scaleX: 1, scaleY: 1, translateX: 50, translateY: 20, unit: 'PT' },
          },
        },
      });

      // Insert Title Text
      requests.push({
        insertText: {
          objectId: titleId,
          text: slide.title,
        },
      });

      // Add Body Box
      requests.push({
        createShape: {
          objectId: bodyId,
          shapeType: 'TEXT_BOX',
          elementProperties: {
            pageObjectId: slideId,
            size: { height: { magnitude: 300, unit: 'PT' }, width: { magnitude: 600, unit: 'PT' } },
            transform: { scaleX: 1, scaleY: 1, translateX: 50, translateY: 100, unit: 'PT' },
          },
        },
      });

      // Insert Body Text
      requests.push({
        insertText: {
          objectId: bodyId,
          text: slide.content,
        },
      });
    });

    // 4. Execute Batch Update
    if (requests.length > 0) {
      await batchUpdatePresentationTool(slides, {
        presentationId: targetPresentationId,
        requests,
      });
    }

    const presentationUrl = `https://docs.google.com/presentation/d/${targetPresentationId}/edit`;

    res.json({
      success: true,
      url: presentationUrl,
      presentationId: targetPresentationId,
      title: presentationTitle,
      message: presentationId ? 'Presentation updated successfully' : 'Presentation created successfully',
    });
  } catch (error: unknown) {
    console.error('Error in /api/analyze:', error);
    const errorMessage = error instanceof Error ? error.message : 'Internal Server Error';
    res.status(500).json({ error: errorMessage });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
