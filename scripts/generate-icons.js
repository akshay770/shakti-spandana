const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("sharp");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "Shakti Spandana Spiritual Lotus Emblem.png");
const outputDirectory = path.join(root, "icons");
const backgroundColor = { r: 250, g: 235, b: 222, alpha: 0 };
const backgroundColorKey = { r: 250, g: 235, b: 222 };
const sizes = [16, 32, 48, 180, 192, 512];

async function main() {
  const image = sharp(source);
  const metadata = await image.metadata();

  if (!metadata.width || !metadata.height) {
    throw new Error(`Could not read image dimensions: ${source}`);
  }

  // Keep the lotus emblem in the crop, omitting the small tagline and wordmark.
  const crop = {
    left: Math.round(metadata.width * 0.22),
    top: 0,
    width: Math.round(metadata.width * 0.56),
    height: Math.round(metadata.height * 0.61),
  };
  await fs.mkdir(outputDirectory, { recursive: true });

  const icoImages = [];
  for (const size of sizes) {
    const cornerRadius = Math.round(size * 0.24);
    const mask = Buffer.from(
      `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${cornerRadius}" fill="#fff"/></svg>`,
    );
    const { data, info } = await sharp(source)
      .extract(crop)
      .resize(size, size, {
        fit: "contain",
        background: backgroundColor,
        kernel: sharp.kernel.lanczos3,
      })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    removeBackground(data);

    const png = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer();

    if (size <= 48) {
      icoImages.push({ size, png });
    }

    const filename =
      size === 180
        ? "apple-touch-icon.png"
        : size === 192 || size === 512
          ? `icon-${size}.png`
          : `favicon-${size}x${size}.png`;
    await fs.writeFile(path.join(outputDirectory, filename), png);
  }

  await fs.writeFile(
    path.join(outputDirectory, "favicon.ico"),
    createIco(icoImages),
  );
}

function removeBackground(data) {
  const tolerance = 12;
  const opaqueDistance = 45;
  for (let offset = 0; offset < data.length; offset += 4) {
    const distance = Math.hypot(
      data[offset] - backgroundColorKey.r,
      data[offset + 1] - backgroundColorKey.g,
      data[offset + 2] - backgroundColorKey.b,
    );
    const opacity = Math.max(0, Math.min(1, (distance - tolerance) / (opaqueDistance - tolerance)));
    data[offset + 3] = Math.round(data[offset + 3] * opacity);
  }
}

function createIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  let offset = header.length;
  for (let index = 0; index < images.length; index += 1) {
    const { size, png } = images[index];
    const entry = 6 + index * 16;
    header.writeUInt8(size === 256 ? 0 : size, entry);
    header.writeUInt8(size === 256 ? 0 : size, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }

  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

main().catch((error) => {
  console.error("Icon generation failed:", error);
  process.exitCode = 1;
});
