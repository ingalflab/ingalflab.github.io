import fs from "node:fs/promises";
import path from "node:path";

const USERNAME = process.env.USERNAME || "ingalflab";
const TOKEN = process.env.GITHUB_TOKEN;
const CACHE_DIR = path.resolve("cache");
const HIDDEN_REPOS = new Set([`${USERNAME}.github.io`]);

const headers = {
  Accept: "application/vnd.github+json",
  "User-Agent": `${USERNAME}-cache-builder`,
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

async function fetchJson(url) {
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchBuffer(url) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": `${USERNAME}-cache-builder` },
    });
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  } catch {
    return null;
  }
}

function resolveAssetUrl(base, rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  try {
    const u = new URL(rawPath.trim(), base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function isImagePath(val) {
  if (!val || typeof val !== "string") return false;
  return (
    /\.(png|jpe?g|webp|svg|ico|gif)(\?.*)?$/i.test(val) ||
    val.startsWith("http://") ||
    val.startsWith("https://") ||
    val.includes("/")
  );
}

function detectPlatformFromFile(filename) {
  const n = (filename || "").toLowerCase();
  if (n.endsWith(".apk") || n.endsWith(".aab")) return "🤖 Android";
  if (n.endsWith(".exe") || n.endsWith(".msi")) return "🪟 Windows";
  if (n.endsWith(".dmg") || n.endsWith(".pkg")) return "🍎 macOS";
  if (n.endsWith(".appimage") || n.endsWith(".deb") || n.endsWith(".rpm")) return "🐧 Linux";
  return null;
}

function buildCandidates(repo, names, exts, customUrl) {
  const bases = [];
  if (repo.has_pages) bases.push(`https://${USERNAME}.github.io/${repo.name}/`);
  bases.push(`https://raw.githubusercontent.com/${USERNAME}/${repo.name}/${repo.default_branch}/`);

  const urls = [];
  if (customUrl) urls.push(customUrl);

  for (const base of bases) {
    for (const name of names) {
      for (const ext of exts) {
        urls.push(`${base}${name}.${ext}`);
      }
    }
  }
  return [...new Set(urls)];
}

function guessExt(url, fallback = "png") {
  try {
    const pathname = new URL(url).pathname;
    const ext = path.extname(pathname).replace(".", "").toLowerCase();
    if (["png", "jpg", "jpeg", "webp", "svg", "ico", "gif"].includes(ext)) {
      return ext;
    }
  } catch {
    // ignora
  }
  return fallback;
}

async function downloadFirstValidAsset(repoDir, assetPrefix, candidates) {
  for (const url of candidates) {
    const buf = await fetchBuffer(url);
    if (buf && buf.length > 0) {
      const ext = guessExt(url);
      const filename = `${assetPrefix}.${ext}`;
      await fs.writeFile(path.join(repoDir, filename), buf);
      return filename;
    }
  }
  return null;
}

async function processRepo(repo) {
  const repoDir = path.join(CACHE_DIR, repo.name);
  await fs.mkdir(repoDir, { recursive: true });

  const primaryBase = repo.has_pages
    ? `https://${USERNAME}.github.io/${repo.name}/`
    : `https://raw.githubusercontent.com/${USERNAME}/${repo.name}/${repo.default_branch}/`;

  const [info, latest] = await Promise.all([
    fetchJson(`${primaryBase}info.json`),
    fetchJson(`${primaryBase}latest.json`),
  ]);

  let accent = null;
  let description = repo.description || "Nessuna descrizione disponibile per questo progetto.";
  let badges = Array.isArray(repo.topics) ? repo.topics.slice(0, 4).map((t) => `#${t}`) : [];
  let iconEmoji = null;
  let customIconUrl = null;
  let customBannerUrl = null;

  if (info && typeof info === "object") {
    if (typeof info.accent === "string" && /^#[0-9a-f]{3,8}$/i.test(info.accent.trim())) {
      accent = info.accent.trim();
    }
    if (typeof info.description === "string" && info.description.trim() && info.description !== "__DESCRIPTION__") {
      description = info.description.trim();
    }
    if (Array.isArray(info.badges) && info.badges.length > 0) {
      badges = info.badges.filter((b) => typeof b === "string" && b.trim()).slice(0, 3);
    }
    if (info.banner) {
      customBannerUrl = resolveAssetUrl(primaryBase, info.banner);
    }
    if (typeof info.icon === "string" && info.icon.trim()) {
      if (isImagePath(info.icon.trim())) {
        customIconUrl = resolveAssetUrl(primaryBase, info.icon.trim());
      } else {
        iconEmoji = info.icon.trim();
      }
    }
  }

  let version = null;
  let platforms = [];
  if (latest && typeof latest === "object") {
    if (typeof latest.tag === "string" && latest.tag.trim()) {
      version = latest.tag.trim();
    }
    const files = [latest.arm64?.file, latest.arm32?.file, latest.file].filter(Boolean);
    platforms = [...new Set(files.map(detectPlatformFromFile).filter(Boolean))];
  }

  const [iconFile, bannerFile] = await Promise.all([
    downloadFirstValidAsset(
      repoDir,
      "icon",
      buildCandidates(
        repo,
        ["icona", "Icona", "icon", "Icon", "myicon", "MyIcon", "favicon", "logo"],
        ["png", "ico", "jpg", "jpeg", "webp", "svg"],
        customIconUrl
      )
    ),
    downloadFirstValidAsset(
      repoDir,
      "banner",
      buildCandidates(repo, ["titolo", "Titolo", "banner", "Banner"], ["png", "webp", "jpg", "jpeg"], customBannerUrl)
    ),
  ]);

  const entry = {
    name: repo.name,
    html_url: repo.html_url,
    page_url: repo.homepage && repo.homepage.trim() ? repo.homepage.trim() : `https://${USERNAME}.github.io/${repo.name}/`,
    language: repo.language || null,
    stargazers_count: repo.stargazers_count ?? 0,
    updated_at: repo.pushed_at || repo.updated_at,
    cache_dir: `cache/${repo.name}`,
    icon_file: iconFile ? `cache/${repo.name}/${iconFile}` : null,
    banner_file: bannerFile ? `cache/${repo.name}/${bannerFile}` : null,
    icon_emoji: iconEmoji,
    accent,
    description,
    badges,
    version,
    platforms,
  };

  await fs.writeFile(path.join(repoDir, "meta.json"), JSON.stringify(entry, null, 2), "utf8");
  return entry;
}

async function main() {
  const repos = await fetchJson(
    `https://api.github.com/users/${USERNAME}/repos?sort=updated&per_page=100&type=public`
  );

  if (!Array.isArray(repos)) {
    throw new Error("Impossibile recuperare la lista dei repository da GitHub.");
  }

  const filtered = repos.filter((r) => !HIDDEN_REPOS.has(r.name) && !r.archived && !r.fork);

  await fs.rm(CACHE_DIR, { recursive: true, force: true });
  await fs.mkdir(CACHE_DIR, { recursive: true });

  const entries = [];
  for (const repo of filtered) {
    entries.push(await processRepo(repo));
  }

  const manifest = {
    generated_at: new Date().toISOString(),
    username: USERNAME,
    count: entries.length,
    repos: entries,
  };

  await fs.writeFile(path.join(CACHE_DIR, "repos.json"), JSON.stringify(manifest, null, 2), "utf8");
  console.log(`Cache aggiornata: ${entries.length} repository salvati in cache/repos.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
