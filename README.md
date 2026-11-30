# LastWave → BitChord compatibility bridge

A small Vercel Node.js bridge. It keeps the personal LastWave URL on the server,
translates BitChord quality preferences into LastWave tiers, and adds the
LastWave playback-intent header to stream requests.

## What it does

- BitChord `max` / `hires` → LastWave `hi_res`
- BitChord `LOSSLESS` → LastWave `lossless`
- BitChord `HIGH` → LastWave `high`
- BitChord `LOW` → LastWave `low`
- BitChord `atmos` → LastWave `atmos` + `atmos=auto`
- Sends `X-LW-Intent: stream` and `User-Agent: LastWave-Player/1.0` for stream calls
- Passes actual stream codec, sample rate and bit depth through; it does not invent quality

## Deploy on Vercel

1. Create a new GitHub repository for this folder and push these files.
2. Import that repository into Vercel. Framework preset: Other.
3. In Vercel → Project → Settings → Environment Variables, add:
   - `LASTWAVE_ADDON_URL` = your personal LastWave dashboard URL
   - `BRIDGE_TOKEN` = a long random secret (at least 32 characters)
4. Apply variables to Production (and Preview only if needed), then redeploy.
5. Your BitChord addon root is:

   `https://YOUR-PROJECT.vercel.app/api/YOUR_BRIDGE_TOKEN`

6. Add that root in BitChord → Settings → Sources → Add an addon.
7. In Sources, select **Best available · Hi-Res first**.

## Important security notes

- Never commit `LASTWAVE_ADDON_URL` or `BRIDGE_TOKEN` to GitHub.
- Do not share the BitChord bridge URL; it contains the bridge token.
- If the URL leaks, rotate `BRIDGE_TOKEN` in Vercel and redeploy.
- Do not publish the personal LastWave URL in screenshots or issues.
- The bridge does not bypass LastWave's daily quota or provider restrictions.

## Routes

- `GET /api/<BRIDGE_TOKEN>/manifest.json`
- `GET /api/<BRIDGE_TOKEN>/search?q=...&quality=hi_res`
- `GET /api/<BRIDGE_TOKEN>/stream/<track-id>?quality=hi_res`

## Notes / limits

- This bridge is designed for Vercel Node.js functions and uses the built-in `fetch`.
- It does not proxy the audio bytes; BitChord receives the upstream playable URL.
- A LastWave stream URL must be directly playable by the BitChord player.
- If LastWave's backend requires signed client headers beyond its personal URL and
  playback-intent header, those must be confirmed from an actual upstream response.
