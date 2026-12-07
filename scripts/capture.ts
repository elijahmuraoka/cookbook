import { basename } from "node:path";
import { captureSchema } from "../lib/model";

const [metadataPath, sourcePath] = Bun.argv.slice(2);
const origin = process.env.COOKBOOK_URL;
const token = process.env.COOKBOOK_AGENT_TOKEN;
const automation = process.env.COOKBOOK_VERCEL_AUTOMATION_SECRET;

if (!origin || !token || !metadataPath) {
  console.error("Set COOKBOOK_URL and COOKBOOK_AGENT_TOKEN, then use: bun --no-env-file scripts/capture.ts recipe.json [source-photo]");
  process.exit(2);
}

try {
  const target = new URL(origin);
  if (target.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(target.hostname)) {
    throw new Error("Use the private HTTPS cookbook URL.");
  }
  const recipe = captureSchema.parse(await Bun.file(metadataPath).json());
  const data = new FormData();
  data.set("recipe", JSON.stringify(recipe));
  if (sourcePath) data.set("sourcePhoto", Bun.file(sourcePath), basename(sourcePath));
  const response = await fetch(new URL("/api/agent/capture", target), {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + token, ...(automation ? { "x-vercel-protection-bypass": automation } : {}) },
    body: data,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Capture returned HTTP " + response.status + ".");
  console.log(new URL(result.editPath, target).href);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Couldn’t save the draft.");
  process.exitCode = 1;
}
