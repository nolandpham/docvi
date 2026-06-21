# Getting Started

Welcome to the project. This is a small fixture file used by the docvi spike to verify translation works end-to-end.

## Installation

Run the following command to install dependencies:

```bash
npm install
```

After installation completes, you can start the development server.

## Configuration

Create a `.env` file at the project root and set the following variables:

- `CF_GATEWAY_URL` — your Cloudflare AI Gateway URL
- `GOOGLE_API_KEY` — your Google AI Studio API key
- `MODEL` — the Gemini model id, for example `gemini-2.5-flash`

## Architecture

The application is split into a main process and a renderer process. The diagram below shows their relationship.

```mermaid
graph TD;
  A[Main process] --> B[Cloudflare Gateway];
  A --> C[SQLite];
  D[Renderer] --> A;
```

That is all. Have fun reading.
