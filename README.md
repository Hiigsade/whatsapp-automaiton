# WhatsApp Automation (`whatsapp-automaiton`)

## Overview

A Node.js and Express 5 webhook server integrating the **Meta WhatsApp Cloud API** with **Google Gemini** (`@google/genai`) to power automated, stateful customer conversations in **Af-Soomaali**.

## Architecture

- **Webhook Server (Express 5):** Receives and verifies incoming Meta WhatsApp Cloud API webhook verification challenges and message payloads (`index.js`).
- **Conversation Context:** Maintains stateful per-user conversation history via an in-memory `Map`.
- **AI Response Generation:** Generates contextual Af-Soomaali responses using the `@google/genai` SDK.
- **Message Dispatch:** Sends automated WhatsApp replies back to users via `axios` against the Meta WhatsApp Cloud API.

## Environment Variables

Configure your environment variables based on `.env.example` before running the server:

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Populate the required Meta WhatsApp Cloud API tokens, webhook verify token, and Google Gemini API key in `.env`.

## Local Installation & Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Start the server:
   ```bash
   node index.js
   ```
