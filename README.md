# Google Slides MCP Server

An MCP server that integrates with Google Slides to create and update presentations using Gemini AI.

## Features

- **Create Presentations:** Generate new slide decks from a text prompt.
- **Update Presentations:** Add content to existing presentations.
- **AI-Powered:** Uses Gemini models (via `@google/generative-ai` SDK) to structure content.
- **Secure:** Uses Backend Proxy pattern to keep API keys and credentials secure on the server.
- **Chat Interface:** Includes a web frontend for conversational interaction.

## Prerequisites

- Node.js 18+
- A Google Cloud Project with the following APIs enabled:
  - Google Slides API
  - Google Drive API (for read access)
- A Gemini API Key (from Google AI Studio)

## Setup

1. **Clone the repository:**
   ```bash
   git clone <repository-url>
   cd google-slides-mcp
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   You need to set the following environment variables. In Cloud Run, these are set in the "Variables & Secrets" tab. locally, you can export them.

   - `GEMINI_API_KEY`: Your Gemini API key.
   - `GOOGLE_CLIENT_ID`: OAuth 2.0 Client ID.
   - `GOOGLE_CLIENT_SECRET`: OAuth 2.0 Client Secret.
   - `GOOGLE_REFRESH_TOKEN`: The refresh token for offline access (see below).

## How to Get Your Refresh Token

To allow the server to access your Google Slides without manual login every time, you need a Refresh Token. This is a one-time setup step.

1. Ensure `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set in your environment (or hardcode them temporarily in `src/getRefreshToken.ts` if running locally).
2. Run the token generation script:
   ```bash
   npm run get-token
   ```
3. A browser window will open (or click the link printed in the terminal).
4. Log in with your Google Account and click "Allow".
5. The script will capture the callback and print your **Refresh Token** in the terminal.
6. **Save this token!** You will use it as the `GOOGLE_REFRESH_TOKEN` environment variable in your deployment.

## Running Locally

1. Build the project:
   ```bash
   npm run build
   ```

2. Start the web server:
   ```bash
   npm run start:web
   ```
   Access the UI at `http://localhost:8080`.

## Deployment (Google Cloud Run)

1. **Build the Docker image:**
   ```bash
   gcloud builds submit --tag gcr.io/PROJECT-ID/google-slides-mcp
   ```

2. **Deploy to Cloud Run:**
   ```bash
   gcloud run deploy google-slides-mcp \
     --image gcr.io/PROJECT-ID/google-slides-mcp \
     --platform managed \
     --allow-unauthenticated \
     --set-env-vars GEMINI_API_KEY=your_key \
     --set-env-vars GOOGLE_CLIENT_ID=your_id \
     --set-env-vars GOOGLE_CLIENT_SECRET=your_secret \
     --set-env-vars GOOGLE_REFRESH_TOKEN=your_token
   ```

## Troubleshooting

- **404 Model Not Found:** If Gemini returns a 404, check `/api/check-models` to see which models are available to your API key.
- **No access, refresh token...:** Ensure `GOOGLE_REFRESH_TOKEN` is set correctly. The server logs will indicate if any credential variable is missing on startup.
