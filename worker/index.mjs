const CATALOG_START = "// BEGIN PRODUCT CATALOG";
const CATALOG_END = "// END PRODUCT CATALOG";
const SESSION_TTL_SECONDS = 60 * 60;
const MAX_REQUEST_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_LENGTH = 2 * 1024 * 1024;

export default {
    async fetch(request, env) {
        const origin = request.headers.get("Origin");
        if (!origin || origin !== env.ALLOWED_ORIGIN) {
            return new Response("Forbidden", { status: 403 });
        }

        const corsHeaders = {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
            "Access-Control-Allow-Headers": "Authorization, Content-Type",
            "Access-Control-Max-Age": "86400",
            "Cache-Control": "no-store",
            "Vary": "Origin"
        };

        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: corsHeaders });
        }

        try {
            const url = new URL(request.url);
            if (url.pathname === "/api/login" && request.method === "POST") {
                return await login(request, env, corsHeaders);
            }
            if (url.pathname === "/api/session" && request.method === "GET") {
                await requireAdmin(request, env);
                return json({ authenticated: true }, 200, corsHeaders);
            }
            if (url.pathname === "/api/products" && request.method === "GET") {
                const file = await readCatalogFile(env);
                return json({ products: extractProducts(decodeBase64(file.content)) }, 200, corsHeaders);
            }
            if (url.pathname === "/api/products" && request.method === "PUT") {
                await requireAdmin(request, env);
                return await updateProducts(request, env, corsHeaders);
            }
            return json({ error: "Not found." }, 404, corsHeaders);
        } catch (error) {
            if (error.status === 401) {
                return json({ error: "Unauthorized." }, 401, corsHeaders);
            }
            if (error.status === 400 || error.status === 413) {
                return json({ error: error.message }, error.status, corsHeaders);
            }
            if (error.status === 409) {
                return json({ error: "index.html changed on GitHub. Reload the page and retry." }, 409, corsHeaders);
            }
            console.error("Catalog API request failed:", error.message);
            return json({ error: "The request could not be completed." }, 500, corsHeaders);
        }
    }
};

async function login(request, env, corsHeaders) {
    requireSecrets(env, ["ADMIN_USERNAME", "ADMIN_PASSWORD", "SESSION_SECRET"]);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        const error = new Error("Invalid login request.");
        error.status = 400;
        throw error;
    }
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (
        !constantTimeEqual(username, env.ADMIN_USERNAME) ||
        !constantTimeEqual(password, env.ADMIN_PASSWORD)
    ) {
        return json({ error: "Invalid username or password." }, 401, corsHeaders);
    }

    const now = Math.floor(Date.now() / 1000);
    const token = await createSessionToken(env.SESSION_SECRET, {
        sub: env.ADMIN_USERNAME,
        iat: now,
        exp: now + SESSION_TTL_SECONDS
    });
    return json({ token, expiresIn: SESSION_TTL_SECONDS }, 200, corsHeaders);
}

async function updateProducts(request, env, corsHeaders) {
    requireSecrets(env, ["GITHUB_TOKEN"]);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        const error = new Error("Invalid product catalog request.");
        error.status = 400;
        throw error;
    }
    const products = body.products;
    try {
        validateProducts(products);
    } catch (error) {
        error.status = 400;
        throw error;
    }

    const file = await readCatalogFile(env);
    const html = decodeBase64(file.content);
    const updatedHtml = replaceProducts(html, products);
    const response = await fetch(githubContentsUrl(env), {
        method: "PUT",
        headers: githubHeaders(env),
        body: JSON.stringify({
            message: "Update product catalog from admin dashboard",
            content: encodeBase64(updatedHtml),
            sha: file.sha,
            branch: env.GITHUB_BRANCH
        })
    });

    if (response.status === 409 || response.status === 422) {
        const error = new Error("GitHub file conflict");
        error.status = 409;
        throw error;
    }
    if (!response.ok) throw new Error(`GitHub write failed: ${response.status}`);

    return json({ saved: true }, 200, corsHeaders);
}

async function readCatalogFile(env) {
    requireSecrets(env, ["GITHUB_TOKEN", "GITHUB_OWNER", "GITHUB_REPO", "GITHUB_BRANCH"]);
    const response = await fetch(githubContentsUrl(env), { headers: githubHeaders(env) });
    if (!response.ok) throw new Error(`GitHub read failed: ${response.status}`);
    return response.json();
}

function githubContentsUrl(env) {
    return `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/contents/index.html?ref=${encodeURIComponent(env.GITHUB_BRANCH)}`;
}

function githubHeaders(env) {
    return {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json"
    };
}

async function requireAdmin(request, env) {
    requireSecrets(env, ["SESSION_SECRET"]);
    const authorization = request.headers.get("Authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match || !(await verifySessionToken(match[1], env.SESSION_SECRET))) {
        const error = new Error("Unauthorized");
        error.status = 401;
        throw error;
    }
}

async function readJson(request) {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) {
        const error = new Error("Request too large");
        error.status = 413;
        throw error;
    }
    try {
        return JSON.parse(text);
    } catch {
        const error = new Error("Invalid JSON");
        error.status = 400;
        throw error;
    }
}

function validateProducts(products) {
    if (!Array.isArray(products) || products.length === 0 || products.length > 200) {
        throw new Error("Invalid product catalog.");
    }

    const ids = new Set();
    const requiredStrings = ["id", "name", "category", "unit", "stock", "mutu", "dimensions", "image", "description"];
    for (const product of products) {
        if (!product || typeof product !== "object" || Array.isArray(product)) {
            throw new Error("Invalid product.");
        }
        for (const field of requiredStrings) {
            if (typeof product[field] !== "string" || product[field].length > (field === "image" ? MAX_IMAGE_LENGTH : 2000)) {
                throw new Error(`Invalid product field: ${field}.`);
            }
        }
        if (!product.id.trim() || ids.has(product.id)) {
            throw new Error("Product IDs must be present and unique.");
        }
        ids.add(product.id);
        if (typeof product.price !== "number" || !Number.isFinite(product.price) || product.price < 0) {
            throw new Error("Invalid product price.");
        }
        if (product.defaultImage !== undefined &&
            (typeof product.defaultImage !== "string" || product.defaultImage.length > MAX_IMAGE_LENGTH)) {
            throw new Error("Invalid default image.");
        }
    }
}

function extractProducts(html) {
    const start = html.indexOf(CATALOG_START);
    const end = html.indexOf(CATALOG_END);
    if (start === -1 || end === -1 || end <= start) {
        throw new Error("Product catalog markers are missing.");
    }
    const block = html.slice(start + CATALOG_START.length, end);
    const match = block.match(/const initialProducts\s*=\s*([\s\S]*);\s*$/);
    if (!match) throw new Error("Product catalog declaration is invalid.");
    const products = JSON.parse(match[1]);
    validateProducts(products);
    return products;
}

function replaceProducts(html, products) {
    validateProducts(products);
    const start = html.indexOf(CATALOG_START);
    const end = html.indexOf(CATALOG_END);
    if (start === -1 || end === -1 || end <= start) {
        throw new Error("Product catalog markers are missing.");
    }
    const declaration = `\n        const initialProducts = ${JSON.stringify(products, null, 12)};\n        `;
    return html.slice(0, start + CATALOG_START.length) +
        declaration +
        html.slice(end);
}

async function createSessionToken(secret, payload) {
    const encodedHeader = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const unsigned = `${encodedHeader}.${encodedPayload}`;
    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
    );
    const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(unsigned)));
    return `${unsigned}.${base64UrlEncode(signature)}`;
}

async function verifySessionToken(token, secret) {
    try {
        const parts = token.split(".");
        if (parts.length !== 3) return false;
        const payload = JSON.parse(base64UrlDecode(parts[1]));
        if (typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) return false;
        const key = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(secret),
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["verify"]
        );
        return crypto.subtle.verify(
            "HMAC",
            key,
            base64UrlDecodeBytes(parts[2]),
            new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
        );
    } catch {
        return false;
    }
}

function requireSecrets(env, names) {
    for (const name of names) {
        if (typeof env[name] !== "string" || !env[name]) {
            throw new Error(`Missing configuration: ${name}`);
        }
    }
}

function constantTimeEqual(left, right) {
    const leftBytes = new TextEncoder().encode(left);
    const rightBytes = new TextEncoder().encode(right);
    let difference = leftBytes.length ^ rightBytes.length;
    const length = Math.max(leftBytes.length, rightBytes.length);
    for (let index = 0; index < length; index++) {
        difference |= (leftBytes[index] || 0) ^ (rightBytes[index] || 0);
    }
    return difference === 0;
}

function encodeBase64(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
}

function decodeBase64(value) {
    const binary = atob(value.replace(/\s/g, ""));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

function base64UrlEncode(value) {
    const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(value) {
    return new TextDecoder().decode(base64UrlDecodeBytes(value));
}

function base64UrlDecodeBytes(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
    return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

function json(body, status, headers) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
    });
}

export { extractProducts, replaceProducts, validateProducts };
