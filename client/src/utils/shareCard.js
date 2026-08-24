/**
 * Share-card image export (P2-03).
 *
 * The acceptance criterion asks for copy-link **plus** a PNG or PDF export. This
 * builds the card as an SVG and rasterises it through a canvas, which keeps the
 * whole thing dependency-free — no html2canvas, no server-side renderer, nothing
 * that has to be kept in step with the page's CSS.
 *
 * The SVG references no external resource, so the canvas is never tainted and
 * `toBlob` works. It also means web fonts do not apply: an SVG rasterised this way
 * can only use fonts already on the machine, so the stack below ends in
 * `sans-serif` and the layout is built to survive whichever one wins.
 */

/** 1200 × 630 is the size every link preview crops to. */
const WIDTH = 1200;
const HEIGHT = 630;

/** Escape text for XML content. Names and branches are user-supplied. */
const esc = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Trim to a length the card can actually fit, with an ellipsis if cut. */
const fit = (value, max) => {
  const text = String(value ?? "");
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
};

const FONT = "Outfit, Inter, Segoe UI, system-ui, sans-serif";

/** One stat block: big number, small label. */
const stat = (x, value, label) => `
    <text x="${x}" y="430" font-family="${FONT}" font-size="64" font-weight="800" fill="#ffffff">${esc(value)}</text>
    <text x="${x}" y="470" font-family="${FONT}" font-size="20" font-weight="600" fill="#71717a" letter-spacing="1.5">${esc(label.toUpperCase())}</text>`;

/**
 * The card as an SVG string.
 *
 * Exported on its own so it can be inspected or reused without going near a
 * canvas — and so the layout is testable as text.
 */
export const buildShareCardSvg = (summary) => {
  const name = fit(summary.name, 26);
  const subtitleParts = [summary.branch, summary.year ? `Year ${summary.year}` : null].filter(
    Boolean
  );
  const subtitle = fit(subtitleParts.join(" · ") || "UniVerse member", 46);

  const skills = (summary.skillsOffered ?? []).slice(0, 4);
  const initials = (summary.name || "?")
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  // Rendered left to right, only as many chips as fit; each chip is sized from its
  // text length so a long skill name does not overflow its pill.
  let chipX = 90;
  const chips = skills
    .map((skill) => {
      const label = fit(skill, 18);
      const width = label.length * 15 + 44;
      if (chipX + width > WIDTH - 90) return "";
      const chip = `
    <rect x="${chipX}" y="272" width="${width}" height="52" rx="26" fill="#18181b" stroke="#27272a" stroke-width="2" />
    <text x="${chipX + width / 2}" y="306" font-family="${FONT}" font-size="22" font-weight="600" fill="#d4d4d8" text-anchor="middle">${esc(label)}</text>`;
      chipX += width + 14;
      return chip;
    })
    .join("");

  const rankLine = summary.rank
    ? `#${summary.rank}${summary.rankOf ? ` of ${summary.rankOf}` : ""}`
    : "—";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#09090b" />
      <stop offset="100%" stop-color="#13138f" stop-opacity="0.35" />
    </linearGradient>
    <linearGradient id="avatar" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3b4eff" />
      <stop offset="100%" stop-color="#1415eb" />
    </linearGradient>
  </defs>

  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)" />
  <rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" fill="none" stroke="#27272a" stroke-width="2" />

  <!-- Wordmark -->
  <rect x="90" y="74" width="46" height="46" rx="12" fill="#252fff" />
  <text x="113" y="106" font-family="${FONT}" font-size="30" font-weight="800" fill="#ffffff" text-anchor="middle">U</text>
  <text x="152" y="106" font-family="${FONT}" font-size="28" font-weight="700" fill="#a1a1aa" letter-spacing="1">UniVerse</text>

  <!-- Identity -->
  <rect x="90" y="164" width="104" height="104" rx="28" fill="url(#avatar)" />
  <text x="142" y="234" font-family="${FONT}" font-size="44" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(initials)}</text>

  <text x="226" y="208" font-family="${FONT}" font-size="52" font-weight="800" fill="#ffffff">${esc(name)}</text>
  <text x="226" y="248" font-family="${FONT}" font-size="24" font-weight="500" fill="#a1a1aa">${esc(subtitle)}</text>

  <!-- Skills taught -->
  ${chips}

  <!-- Stats -->
  <line x1="90" y1="366" x2="${WIDTH - 90}" y2="366" stroke="#27272a" stroke-width="2" />
  ${stat(90, summary.sessionsTaught ?? 0, "Sessions taught")}
  ${stat(400, summary.uniqueMentees ?? 0, "Students reached")}
  ${stat(700, summary.clarityScore ? `${summary.clarityScore}/5` : "—", "Clarity")}
  ${stat(940, rankLine, "Rank")}

  <text x="90" y="560" font-family="${FONT}" font-size="22" font-weight="500" fill="#52525b">Peer skill exchange on campus${summary.handle ? ` · /p/${esc(summary.handle)}` : ""}</text>
</svg>`;
};

/**
 * Rasterise the card and hand it to the browser as a download.
 *
 * Resolves once the file has been offered, rejects if the browser could not
 * decode the SVG — the caller shows the error rather than failing silently, since
 * a button that appears to do nothing is worse than one that explains itself.
 */
export const downloadShareCardPng = (summary) =>
  new Promise((resolve, reject) => {
    const svg = buildShareCardSvg(summary);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const image = new Image();

    const cleanup = () => URL.revokeObjectURL(url);

    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        // Twice the logical size, so the PNG still looks sharp on a retina screen.
        canvas.width = WIDTH * 2;
        canvas.height = HEIGHT * 2;

        const context = canvas.getContext("2d");
        context.scale(2, 2);
        context.drawImage(image, 0, 0, WIDTH, HEIGHT);

        canvas.toBlob((png) => {
          cleanup();
          if (!png) {
            reject(new Error("Could not encode the image"));
            return;
          }

          const link = document.createElement("a");
          link.href = URL.createObjectURL(png);
          link.download = `universe-${summary.handle ?? summary.id}.png`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          // Give the click a tick to be handled before the blob URL disappears.
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          resolve();
        }, "image/png");
      } catch (error) {
        cleanup();
        reject(error);
      }
    };

    image.onerror = () => {
      cleanup();
      reject(new Error("Could not render the card"));
    };

    image.src = url;
  });

export default { buildShareCardSvg, downloadShareCardPng };
