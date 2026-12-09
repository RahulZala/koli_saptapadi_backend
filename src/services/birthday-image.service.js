const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const { escapeXml } = require("../utils/birthday");

const templatePath = path.join(__dirname, "../assets/birthday-template.svg");
const logoPath = path.join(__dirname, "../assets/koli-saptapadi-logo.png");

async function generateBirthdayImage(userName, userId) {
  const [template, logo] = await Promise.all([
    fs.promises.readFile(templatePath, "utf8"),
    fs.promises.readFile(logoPath)
  ]);
  const name = String(userName || "Friend").trim().slice(0, 48) || "Friend";
  const fontSize = Math.max(20, Math.min(66, Math.floor(720 / (name.length * 0.68))));
  const svg = template
    .replace("{{LOGO_DATA_URI}}", `data:image/png;base64,${logo.toString("base64")}`)
    .replace("{{USERNAME}}", escapeXml(name))
    .replace("{{NAME_FONT_SIZE}}", String(fontSize))
    .replace("{{USER_ID}}", escapeXml(userId));

  return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { generateBirthdayImage };
