# Shield

Hedge your business without knowing how. Describe your line of business and the dollars you need protected — Shield scans open [Kalshi](https://kalshi.com) markets, ranks the best hedges with AI, and sizes the contracts.

## Setup

```bash
npm install
cp .env.example .env.local
# add OPENAI_API_KEY
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Optional: pre-sync markets

```bash
curl -X POST http://localhost:3000/api/markets/sync
```

## Env

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENAI_API_KEY` | Recommended | Risk extraction, ranking, embeddings |
| `OPENAI_BASE_URL` | No | Compatible API base URL |
| `OPENAI_CHAT_MODEL` | No | Default `gpt-4o-mini` |
| `OPENAI_EMBED_MODEL` | No | Default `text-embedding-3-small` |
| `KALSHI_API_BASE` | No | Default production public API |

Without an OpenAI key, Shield still runs using keyword retrieval and heuristic ranking (demo mode).

## Phase A scope

Recommend only — no Kalshi order placement yet.
