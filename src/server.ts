import express from 'express';
import { google } from 'googleapis';
import path from 'path';
import { fileURLToPath } from 'url';
import { createPresentationTool } from './tools/createPresentation.js';
import { batchUpdatePresentationTool } from './tools/batchUpdatePresentation.js';
import { slides_v1 } from 'googleapis';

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

// Initialize Google Auth
const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET);
oauth2Client.setCredentials({
  refresh_token: REFRESH_TOKEN,
});

const slides = google.slides({
  version: 'v1',
  auth: oauth2Client,
});

type GeminiSlide = { title: string; content: string };
type GeminiResponse = { title: string; slides: GeminiSlide[] };

const callGemini = async (prompt: string): Promise<GeminiResponse> => {
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not configured');

  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${GEMINI_API_KEY}`;

  const systemPrompt = `
    You are a presentation assistant. Create a Google Slides presentation structure based on the user's request.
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

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [{ text: systemPrompt + '\n\nUser Request: ' + prompt }],
        },
      ],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Gemini API Error: ${err}`);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await response.json()) as any;
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!text) throw new Error('No content received from Gemini');

  // Clean up potential markdown code blocks
  const jsonStr = text
    .replace(/```json/g, '')
    .replace(/```/g, '')
    .trim();
  return JSON.parse(jsonStr);
};

app.post('/api/analyze', async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required' });
      return;
    }

    console.log('Generating presentation for:', prompt);

    // 1. Get structure from Gemini
    const presentationData = await callGemini(prompt);
    console.log('Gemini generated structure:', presentationData.title);

    // 2. Create Presentation
    const createResult = await createPresentationTool(slides, {
      title: presentationData.title,
    });

    // Parse the result to get ID (the tool returns a specific content structure)
    // The tool returns { content: [{ type: 'text', text: JSON.stringify(...) }] }
    const createData = JSON.parse(createResult.content[0].text);
    const presentationId = createData.presentationId;

    if (!presentationId) throw new Error('Failed to get presentation ID');

    // 3. Build Batch Updates
    const requests: slides_v1.Schema$Request[] = [];

    presentationData.slides.forEach((slide: GeminiSlide, index: number) => {
      const slideId = `slide_${index}`;
      const titleId = `title_${index}`;
      const bodyId = `body_${index}`;

      // Create Slide
      requests.push({
        createSlide: {
          objectId: slideId,
          slideLayoutReference: { predefinedLayout: 'BLANK' }, // Using BLANK to manually place boxes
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
        presentationId,
        requests,
      });
    }

    const presentationUrl = `https://docs.google.com/presentation/d/${presentationId}/edit`;

    res.json({
      success: true,
      url: presentationUrl,
      title: presentationData.title,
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
