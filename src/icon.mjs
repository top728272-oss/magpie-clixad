import { readFileSync } from "node:fs";

export const ICON_SVG = readFileSync(new URL("../icon.svg", import.meta.url), "utf8").replace(/\r\n/g, "\n");

export const ICON_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(ICON_SVG, "utf8").toString("base64")}`;
