import { createHash } from "node:crypto";
import sharp from "sharp";
import { maxUploadBytes, RequestError } from "./model";

export const imageTypes: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" };

export async function preparePhoto(file: File, original: boolean) {
  if (!file.size || file.size > maxUploadBytes) {
    throw new RequestError(413, "Choose an image under 3.8 MB. Your other edits are still here.");
  }
  const sourceBytes = Buffer.from(await file.arrayBuffer());
  let bytes = sourceBytes;
  let extension = "";
  let sourceExtension = "";
  try {
    const image = sharp(bytes, { failOn: "error", limitInputPixels: 45_000_000 });
    const metadata = await image.metadata();
    extension = metadata.format === "jpeg" ? "jpg"
      : metadata.format === "heif" && metadata.compression === "av1" ? "avif"
      : metadata.format ?? "";
    if (!Object.hasOwn(imageTypes, extension) || (metadata.pages ?? 1) !== 1) {
      throw new Error("Unsupported still image");
    }
    sourceExtension = extension;
    if (original) await image.clone().resize(64, 64, { fit: "inside" }).toBuffer();
    else {
      bytes = Buffer.from(await image.autoOrient().resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 85 }).toBuffer());
      extension = "webp";
    }
  } catch {
    throw new RequestError(415, "This image couldn’t be opened. Choose a still JPEG, PNG, WebP or AVIF.");
  }
  const id = (original ? "source-" : "dish-") + createHash("sha256").update(bytes).digest("hex") + "." + extension;
  return {
    id, bytes, mime: imageTypes[extension],
    original: original ? undefined : {
      id: "source-" + createHash("sha256").update(sourceBytes).digest("hex") + "." + sourceExtension,
      bytes: sourceBytes, mime: imageTypes[sourceExtension],
    },
  };
}
