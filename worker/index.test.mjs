import assert from "node:assert/strict";
import test from "node:test";
import worker, { extractProducts, replaceProducts, validateProducts } from "./index.mjs";

const sampleProducts = [
    {
        id: "PRD-TEST",
        name: "Concrete Product",
        category: "Ready Mix",
        price: 250000,
        unit: "M3",
        stock: "Ready",
        mutu: "K-300",
        dimensions: "1 m3",
        image: "https://example.com/image.jpg",
        defaultImage: "https://example.com/image.jpg",
        description: "Test; catalog entry"
    }
];

const sourceHtml = [
    "<script>",
    "// BEGIN PRODUCT CATALOG",
    `const initialProducts = ${JSON.stringify(sampleProducts)};`,
    "// END PRODUCT CATALOG",
    "const appLoaded = true;",
    "</script>"
].join("\n");

test("reads products from the marked catalog in index.html", () => {
    assert.deepEqual(extractProducts(sourceHtml), sampleProducts);
});

test("replaces only the product catalog and preserves other HTML", () => {
    const updatedProducts = [{ ...sampleProducts[0], name: "Concrete Product Updated" }];
    const updatedHtml = replaceProducts(sourceHtml, updatedProducts);

    assert.deepEqual(extractProducts(updatedHtml), updatedProducts);
    assert.match(updatedHtml, /const appLoaded = true;/);
    assert.match(updatedHtml, /<\/script>/);
});

test("rejects duplicate IDs and invalid prices", () => {
    assert.throws(() => validateProducts([...sampleProducts, sampleProducts[0]]));
    assert.throws(() => validateProducts([{ ...sampleProducts[0], price: -1 }]));
});

test("admin login authorizes a GitHub catalog commit", async () => {
    const originalFetch = globalThis.fetch;
    let html = sourceHtml;
    let putCount = 0;
    globalThis.fetch = async (url, options = {}) => {
        if (options.method === "PUT") {
            putCount += 1;
            html = Buffer.from(JSON.parse(options.body).content, "base64").toString("utf8");
            return new Response(JSON.stringify({ committed: true }), { status: 200 });
        }
        return new Response(JSON.stringify({
            content: Buffer.from(html, "utf8").toString("base64"),
            sha: "current-sha"
        }), { status: 200 });
    };

    const env = {
        ALLOWED_ORIGIN: "https://betonprecast.github.io",
        GITHUB_OWNER: "betonprecast",
        GITHUB_REPO: "Beton_Precast",
        GITHUB_BRANCH: "main",
        GITHUB_TOKEN: "test-token",
        ADMIN_USERNAME: "admin",
        ADMIN_PASSWORD: "strong-test-password",
        SESSION_SECRET: "a-test-session-secret-with-more-than-32-characters"
    };
    const origin = { headers: { Origin: env.ALLOWED_ORIGIN } };

    try {
        const unauthorized = await worker.fetch(new Request("https://worker.test/api/products", {
            method: "PUT",
            ...origin,
            headers: { ...origin.headers, "Content-Type": "application/json" },
            body: JSON.stringify({ products: sampleProducts })
        }), env);
        assert.equal(unauthorized.status, 401);

        const login = await worker.fetch(new Request("https://worker.test/api/login", {
            method: "POST",
            ...origin,
            headers: { ...origin.headers, "Content-Type": "application/json" },
            body: JSON.stringify({ username: "admin", password: "strong-test-password" })
        }), env);
        assert.equal(login.status, 200);
        const { token } = await login.json();

        const updatedProducts = [{ ...sampleProducts[0], name: "Updated Product" }];
        const saved = await worker.fetch(new Request("https://worker.test/api/products", {
            method: "PUT",
            headers: {
                ...origin.headers,
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ products: updatedProducts })
        }), env);
        assert.equal(saved.status, 200);
        assert.equal(putCount, 1);
        assert.deepEqual(extractProducts(html), updatedProducts);
    } finally {
        globalThis.fetch = originalFetch;
    }
});
