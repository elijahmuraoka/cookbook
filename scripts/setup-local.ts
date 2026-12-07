import { randomBytes, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseEnv } from "node:util";

const configFile = ".env.local";
const names = ["COOKBOOK_OWNER_KEY", "COOKBOOK_DATA_DIR"] as const;

async function verifyConfig(requested?: string) {
  if (!(await lstat(configFile)).isFile()) {
    throw new Error("Use a regular .env.local file for this local setup.");
  }
  const config = parseEnv(await readFile(configFile, "utf8"));
  const key = config.COOKBOOK_OWNER_KEY?.replaceAll("\\$", "$");
  const store = config.COOKBOOK_DATA_DIR?.replaceAll("\\$", "$");
  const keyLength = key?.length ?? 0;
  if (keyLength < 32 || keyLength > 160 || !store || !isAbsolute(store)) {
    throw new Error("The existing .env.local needs a cookbook key of 32 to 160 characters and an absolute COOKBOOK_DATA_DIR. Review the file locally, then rerun setup.");
  }
  if (requested && resolve(store) !== requested) {
    throw new Error("This checkout already points to a different data directory. Keep its .env.local or use a fresh checkout.");
  }
  if (hasOverrides(key, store)) {
    throw new Error("The effective owner key or data directory differs from .env.local. Use a clean shell and literal values in the configuration.");
  }
  const directory = await stat(store).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  });
  if (!directory?.isDirectory()) {
    throw new Error("The configured cookbook data directory is missing or is not a directory. Reconnect the storage or verify its path before starting the cookbook.");
  }
}

function hasOverrides(key?: string, store?: string) {
  const values = [key, store];
  return names.some((name, i) => process.env[name] !== undefined && process.env[name] !== values[i]);
}

function quotePath(path: string) {
  const quote = ["'", "`", '"'].find(delimiter => !path.includes(delimiter));
  if (!quote || /[\u0000-\u001f]/u.test(path)) throw new Error("Choose a data directory with a simpler path name.");
  return quote + path.replaceAll("$", "\\$") + quote;
}

async function intendedPath(directory: string): Promise<string> {
  try {
    return await realpath(directory);
  } catch (error) {
    const parent = dirname(directory);
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || parent === directory) throw error;
    return join(await intendedPath(parent), basename(directory));
  }
}

function requireOutside(checkout: string, directory: string) {
  const location = relative(checkout, directory);
  if (location === "" || (!isAbsolute(location) && location !== ".." && !location.startsWith(".." + sep))) {
    throw new Error("Choose a data directory outside this checkout so recipe files stay out of Git.");
  }
}

async function setup() {
  const [argument, ...extra] = Bun.argv.slice(2);
  if (extra.length || argument?.startsWith("-")) throw new Error("Usage: bun run setup:local [data-directory]");
  const requested = argument ? resolve(argument) : undefined;
  try {
    await verifyConfig(requested);
    console.log("Your local configuration is ready. Your cookbook key is in .env.local.");
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (hasOverrides()) {
    throw new Error("An owner key or data directory is already set in this environment. Use a clean shell to initialize a new cookbook.");
  }

  const directory = requested ?? join(homedir(), "cookbook-data");
  const quotedDirectory = quotePath(directory);
  const checkoutPath = await realpath(".");
  requireOutside(checkoutPath, await intendedPath(directory));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  requireOutside(checkoutPath, await realpath(directory));
  if ((await readdir(directory)).length > 0) {
    throw new Error("Choose an empty data directory for a new cookbook. For an existing cookbook, use its current configuration or restore its backup.");
  }

  const temporary = configFile + "." + randomUUID();
  await writeFile(temporary, "COOKBOOK_DATA_DIR=" + quotedDirectory + "\nCOOKBOOK_OWNER_KEY="
    + randomBytes(32).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
  try {
    // Publish a complete file without replacing a configuration written by another run.
    await link(temporary, configFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    await verifyConfig(requested);
  } finally {
    await unlink(temporary);
  }
  console.log("Your local configuration is ready. Your cookbook key is in .env.local.");
}

try {
  await setup();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Cookbook setup failed.");
  process.exitCode = 1;
}
