# ArunAgile — YouTube Interview Coach

Turn any public YouTube video into an interactive AI mock interview powered by the **Gemini API**. Built with **Next.js (App Router)** and **Vanilla CSS**, ready to deploy on **Vercel**.

## Features

- **Direct YouTube video analysis:** Paste any `watch?v=`, `youtu.be/`, `shorts/`, `embed/`, or `live/` URL — Gemini analyzes both audio and on-screen visuals/slides.
- **Transcript fallback:** Expand the transcript drawer to practice from private videos or study notes.
- **One-question-at-a-time coaching:** Conversational mock interview with instant `X / 10` grading, strengths, improvement points, and ideal model answers.
- **Interactive commands:** Click or type `hint`, `clarify`, `follow-up`, `skip`, or `summary` at any time.
- **Timestamped video player:** Jump directly to the exact `[MM:SS]` moment in the embedded YouTube player for every feedback card.
- **Final Scorecard & Markdown export:** Review your overall score, retry missed questions, jump to an advanced round, or download a `.md` report.
- **Vercel-safe key handling:** Reads `GEMINI_API_KEY` from server environment variables automatically, and also lets visitors optionally provide their own key in Settings (`sessionStorage` only).

## Deploy to Vercel

1. Import **`arun9966/arunagile-interview-coach`** in [Vercel](https://vercel.com/new).
2. Add Environment Variables:
   - `GEMINI_API_KEY` — your key from [Google AI Studio](https://aistudio.google.com/apikey)
   - `GEMINI_MODEL` *(optional)* — defaults to `gemini-3.5-flash-lite`
3. Click **Deploy**.

`vercel.json` configures `maxDuration: 60` for `/api/interview` and `/api/grade` so video understanding requests have generous headroom.

## Local Development

```bash
cp .env.example .env.local
# Add GEMINI_API_KEY to .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.
