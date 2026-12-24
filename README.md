# FBC McAllen Live Translator — Cloudflare proof of concept

This package replaces browser text-to-speech with an actual Spanish audio broadcast. The operator's laptop sends microphone audio to OpenAI's dedicated Realtime translation model. The returned Spanish audio is converted to 24 kHz mono PCM and relayed through a Cloudflare Durable Object to the invited phones via secure WebSockets. There are no transcripts or recordings saved by this application. Service-provider processing and policies still apply.

## Windows: publish it

1. Create/sign in to your own Cloudflare account at https://dash.cloudflare.com/.
2. Install Node.js 22 LTS or newer, if needed: https://nodejs.org/en/download.
3. Extract the ZIP to a folder, then double-click **Deploy-FBC.bat**. It logs in to Cloudflare, deploys, and prompts for three secrets. Do not paste secret values in chat or share screenshots where secrets are visible.
   - `OPENAI_API_KEY`: use the existing key you created in OpenAI Platform. API billing/model access must be active.
   - `STUDIO_PASSWORD`: choose a separate, strong password at least 12 characters long. Only the laptop operator should know it.
   - `ROOM_PASSWORD`: enter `Christmas` for the first test, or a stronger invitation password later.
4. Copy the published HTTPS `workers.dev` URL displayed by Wrangler. It is unique to your Cloudflare account. Open that URL with `/studio` at the end on the laptop. Enter the studio password. Click Copy beside the private listener invitation, then send that link (not the studio link) to your wife.
5. On the laptop: confirm permission, click Start broadcast, allow microphone access, and wait for LIVE. On her phone: open the private invitation link, enter the listener password, and tap Escuchar. Use headphones and keep the browser open. End broadcast on the laptop when finished.

Cloudflare dashboard alternative for secrets: Workers & Pages → the deployed FBC worker → Settings → Variables and Secrets → Add → Secret. The final deploy must have all three secret variables above. Never store API keys in source code or browser scripts. Cloudflare's dashboard is at https://dash.cloudflare.com/.

## Testing and limitations

- One Spanish voice from the dedicated translation model in the first streaming proof of concept; three separate voice profiles come later, subject to supported translation voice options.
- Up to 25 concurrent listener connections; this is a proof-of-concept cap, not a proven production capacity. The listener invite link is stable until the studio password changes. Share it only with invited listeners. `Christmas` is for a temporary small test, not production.
- Use Chrome/Edge on the laptop, and a recent Chrome/Safari browser on the phone. Tap Escuchar to unlock phone audio. Network quality, translation time and browser audio buffering determine real latency. A screen lock or background tab may suspend mobile playback.
- Node syntax checks and mocked access/API-request tests pass. A real Cloudflare deployment, OpenAI session, and laptop-to-phone audio test are still required. No live usage charges have been incurred in this package preparation. Cloudflare and OpenAI usage may incur separate costs.
- A failed or interrupted connection is reported. Listeners retry when disconnected; the operator restarts broadcast after a host/AI disconnect. Do not rely on the proof of concept for accessibility-critical production until tested under expected church network conditions.

## Development

`npm install`, `npm run check`, `node tests/access-test.mjs`, `npm run dev`, `npm run deploy`. Set local secrets using an ignored `.dev.vars` file only if testing locally. No secrets are shipped in this ZIP.
