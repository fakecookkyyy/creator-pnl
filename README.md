# Creator PnL

Stats cards for YouTube Studio, inspired by trading PnL cards. Free and open source (MIT).

Adds a **Flex** button to your YouTube Studio Overview page. Click it, pick a period, and get a shareable card with your stats over your own image or video.

![Example card](docs/card.png)

*Example card with made-up numbers.*

## What it does

- **Five time ranges:** Daily, 48h, 28 days, Monthly, Lifetime. Your numbers are read in the background when you open Studio, so the card opens right away.
- **All, Long-form or Shorts:** each has its own views, subs and revenue for every time range
- **Pick the big number:** subs, views or revenue
- **Pick what shows:** subscribers, views, revenue, channel name, profile picture
- **Backgrounds:** five 3D renders made for this project (source in `art/`), your own image (PNG, JPG, WebP, GIF), or your own video (MP4, WebM)
- **Four looks:** Trader, Editor, Clean and Glass. Switch under Customize, then UI display.
- **Customize:** 3:2, 16:9 or 1:1, text on the left or right, your own colors for gains, losses and text, bold, text shadow, box on or off. Drag the card to move your own image or video.
- **Sound:** your video plays with its sound in the preview, with pause and seek. Or add your own music file.
- **Export:** PNG, JPG, WebP or MP4 in three sizes, or copy to clipboard. Videos are up to 60 seconds and keep the sound, with a button to turn it off. If your browser cannot record MP4, you get WebM.

## Install from source

1. Download this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Open [YouTube Studio](https://studio.youtube.com/), go to your Overview, and press **Flex**.

## Can people fake it?

The extension makes faking harder, but cannot rule it out:

- The numbers are read from hidden, freshly loaded copies of Studio, so edits made to the page you are on never reach it.
- The 28-day views and subscribers are read from two places in YouTube Studio. If they disagree, no card is made. Other numbers are not cross-checked.
- There is no field for typing or changing a number.
- The real card is drawn on a hidden canvas, so painting over the preview with Inspect does not change what you copy or download. Right-click is off in the editor.

No browser extension can fully block Inspect. Someone determined can still edit the finished picture, interfere while the page loads, or change this source code. Treat a card as a nice way to share stats, not as proof.

## Limits

- YouTube Studio must be in English.
- Daily is the last full day YouTube has finished counting, not today.
- YouTube only gives live 48-hour numbers for views. On the 48h card, subs and revenue are the last two full days.
- YouTube has revenue about a day later than views. Daily and 48h revenue use the latest days that have it, and the Daily card shows the date.
- Long-form is what YouTube calls "Videos". Live streams and posts count only in All. Shorts and long-form subs can add up to more than All, because YouTube files most unsubscribes under "Other".
- On Shorts and Long-form cards, Lifetime subs are the subs gained from that type, and 48h views are the last two full days.
- YouTube Studio uses 28 days, not 30, so the card does too.
- YouTube rounds most numbers on Overview (for example `7.9M`). The card shows what YouTube shows.
- It works on the new Studio layout and on the classic one, including when [OG Studio](https://chromewebstore.google.com/detail/og-studio-old-youtube-stu/bgbcbjlpkpmledpkkbgbhfhfjcliedpe) brings the classic one back.
- If YouTube redesigns Overview, the reader in `extension/reader.js` may need an update.

## Security

- No special permissions. It runs only on `studio.youtube.com`.
- No server, analytics, remote code or runtime dependencies.
- It does not read cookies, passwords or login tokens.
- The editor's content security policy blocks network connections. The one outside file it loads is your profile picture, from YouTube's image servers.

See [PRIVACY.md](PRIVACY.md).

## Tests

```bash
npm install
npx playwright install chromium
npm test
```

The tests load the real extension against a mock Studio page (`tests/studio.html`).

---

Not affiliated with or endorsed by YouTube or Google. YouTube is a trademark of Google LLC.
