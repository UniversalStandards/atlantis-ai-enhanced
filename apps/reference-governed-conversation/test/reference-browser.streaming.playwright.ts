import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "@playwright/test";

const execFile = promisify(execFileCallback);
const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));
const origin = "http://reference-stream.test";
const appPath = "/apps/reference-governed-conversation/src";
const eventStorePath = "/packages/event-store/src";
let compiledRoot: string;

const fixture = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <script type="importmap">
      {
        "imports": {
          "@atlantis/event-store/governed-conversation": "${eventStorePath}/governed-conversation.js",
          "@atlantis/contracts/approval-control": "/packages/contracts/src/approval-control.js"
        }
      }
    </script>
  </head>
  <body>
    <label>Tenant <input data-testid="tenant-id" /></label>
    <label>User <input data-testid="user-id" /></label>
    <label>Conversation <input data-testid="open-conversation-id" /></label>
    <label>Message <input data-testid="message-input" /></label>
    <input data-testid="tool-name" hidden />
    <input data-testid="resolved-by" hidden />
    <input data-testid="resolved-at" hidden />
    <button data-testid="sign-in">Sign in</button>
    <button data-testid="create-conversation">Create conversation</button>
    <button data-testid="send-message">Send message</button>
    <button data-testid="sign-out" hidden></button>
    <button data-testid="open-conversation">Open conversation</button>
    <button data-testid="request-tool" hidden></button>
    <button data-testid="execute-tool" hidden></button>
    <button data-testid="approve-tool" hidden></button>
    <button data-testid="delete-conversation">Delete conversation</button>
    <section data-testid="shell" role="status" aria-live="polite"></section>
    <pre data-testid="audit-types"></pre>
    <pre data-testid="audit-message-contents"></pre>
    <pre data-testid="error" role="alert"></pre>
    <pre data-testid="result" role="status"></pre>
    <script type="module">
      import { mountReferenceConversationBrowserApp } from "${appPath}/browser-runtime.js";
      import { ReferenceConversationApp } from "${appPath}/reference-app.js";
      import { GovernedConversationService } from "${eventStorePath}/governed-conversation.js";

      const secondChunk = new Promise((resolve) => {
        document.addEventListener("release-second-chunk", resolve, { once: true });
      });
      const provider = {
        async *stream() {
          yield "<first>";
          await secondChunk;
          if (location.search === "?outcome=error") throw new Error("tenant-a provider error");
          yield " second";
        },
      };
      const app = new ReferenceConversationApp(new GovernedConversationService(undefined, provider));
      // Observe the real send promise so assertions wait for the late response handler.
      const sendMessage = app.sendMessage.bind(app);
      app.sendMessage = (...args) => {
        const response = sendMessage(...args);
        const markSettled = () => setTimeout(() => document.body.dataset.sendSettled = "yes", 0);
        response.then(markSettled, markSettled);
        return response;
      };
      mountReferenceConversationBrowserApp(document, app);
    </script>
  </body>
</html>`;

test.beforeAll(async () => {
  compiledRoot = await mkdtemp(join(tmpdir(), "atlantis-reference-stream-"));
  await execFile(
    process.execPath,
    [
      join(repositoryRoot, "node_modules/typescript/bin/tsc"),
      "--module", "nodenext",
      "--moduleResolution", "nodenext",
      "--target", "es2022",
      "--outDir", compiledRoot,
      "--rootDir", repositoryRoot,
      join(repositoryRoot, appPath, "browser-runtime.ts"),
      join(repositoryRoot, "/packages/contracts/src/approval-control.ts"),
    ],
    { cwd: repositoryRoot },
  );
});

test.afterAll(async () => {
  await rm(compiledRoot, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => {
  await page.route(`${origin}/**`, async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture });
      return;
    }
    await route.fulfill({ path: join(compiledRoot, pathname), contentType: "text/javascript; charset=utf-8" });
  });
});

test("renders the first assistant chunk before the provider completes and stores one final reply", async ({ page }) => {
  await page.goto(origin);
  await expect(page.locator("[data-context='identity']")).toHaveText("signed-out");
  await page.getByTestId("tenant-id").fill("tenant-a");
  await page.getByTestId("user-id").fill("user-a");
  await page.getByTestId("sign-in").click();
  await page.getByTestId("create-conversation").click();
  await expect(page.locator("[data-context='conversation']")).toHaveText("conversation-1");

  const messages = page.locator("[data-context='messages']");
  const draft = page.locator("[data-context='streaming-assistant']");
  const auditContents = page.getByTestId("audit-message-contents");
  const auditTypes = page.getByTestId("audit-types");
  await page.getByTestId("message-input").fill("stream a reply");
  await page.getByTestId("send-message").click();

  await expect(draft).toHaveText("<first>");
  await expect(messages).toHaveText("user:stream a reply");
  await expect(auditContents).toHaveText("stream a reply");
  await expect(auditTypes).toHaveText("conversation.created|conversation.message");
  await expect(page.getByTestId("result")).toBeEmpty();

  await page.evaluate(() => document.dispatchEvent(new Event("release-second-chunk")));

  await expect(messages).toHaveText("user:stream a reply|assistant:<first> second");
  await expect(auditContents).toHaveText("stream a reply|<first> second");
  await expect(auditTypes).toHaveText("conversation.created|conversation.message|conversation.message");
  await expect(draft).toHaveText("");
  await expect(page.getByTestId("result")).toHaveText("<first> second");
  await expect(page.getByTestId("error")).toBeEmpty();
});

test("ignores a concurrent send in the same conversation and accepts a later send", async ({ page }) => {
  await page.goto(origin);
  await expect(page.locator("[data-context='identity']")).toHaveText("signed-out");
  await page.getByTestId("tenant-id").fill("tenant-a");
  await page.getByTestId("user-id").fill("user-a");
  await page.getByTestId("sign-in").click();
  await page.getByTestId("create-conversation").click();

  const input = page.getByTestId("message-input");
  const send = page.getByTestId("send-message");
  const draft = page.locator("[data-context='streaming-assistant']");
  const contents = page.getByTestId("audit-message-contents");
  await input.fill("first request");
  await send.click();
  await expect(draft).toHaveText("<first>");
  await input.fill("overlapping request");
  await send.click();
  await expect(contents).toHaveText("first request");
  await expect(draft).toHaveText("<first>");

  await page.evaluate(() => document.dispatchEvent(new Event("release-second-chunk")));
  await expect(contents).toHaveText("first request|<first> second");
  await input.fill("later request");
  await send.click();
  await expect(contents).toHaveText("first request|<first> second|later request|<first> second");
  await expect(page.getByTestId("error")).toBeEmpty();
});

for (const outcome of ["complete", "error"]) {
  test(`keeps tenant B isolated when tenant A's stream settles with ${outcome}`, async ({ page }) => {
    await page.goto(`${origin}/?outcome=${outcome}`);
    await expect(page.locator("[data-context='identity']")).toHaveText("signed-out");
    await page.getByTestId("tenant-id").fill("tenant-a");
    await page.getByTestId("user-id").fill("user-a");
    await page.getByTestId("sign-in").click();
    await page.getByTestId("create-conversation").click();
    await page.getByTestId("message-input").fill("tenant-a private message");
    await page.getByTestId("send-message").click();
    const draft = page.locator("[data-context='streaming-assistant']");
    await expect(draft).toHaveText("<first>");

    await page.getByTestId("tenant-id").fill("tenant-b");
    await page.getByTestId("user-id").fill("user-b");
    await page.getByTestId("sign-in").click();
    await page.getByTestId("create-conversation").click();
    const conversation = page.locator("[data-context='conversation']");
    await expect(page.getByTestId("result")).toHaveText(/^conversation-\d+$/);
    const tenantBConversation = await page.getByTestId("result").innerText();
    await expect(conversation).toHaveText(tenantBConversation);
    await expect(draft).toBeEmpty();

    await page.evaluate(() => document.dispatchEvent(new Event("release-second-chunk")));
    await expect(page.locator("body")).toHaveAttribute("data-send-settled", "yes");
    await expect(page.locator("[data-context='identity']")).toHaveText("tenant=tenant-b;user=user-b");
    await expect(conversation).toHaveText(tenantBConversation);
    await expect(draft).toBeEmpty();
    await expect(page.locator("[data-context='messages']")).toBeEmpty();
    await expect(page.getByTestId("result")).toHaveText(tenantBConversation);
    await expect(page.getByTestId("error")).toBeEmpty();
    await expect(page.getByTestId("audit-types")).toHaveText("conversation.created");
    await expect(page.getByTestId("audit-message-contents")).toBeEmpty();
  });
}

test("returning to the same conversation shows the saved reply without restoring the stream draft", async ({ page }) => {
  await page.goto(origin);
  await expect(page.locator("[data-context='identity']")).toHaveText("signed-out");
  await page.getByTestId("tenant-id").fill("tenant-a");
  await page.getByTestId("user-id").fill("user-a");
  await page.getByTestId("sign-in").click();
  await page.getByTestId("create-conversation").click();
  const result = page.getByTestId("result");
  await expect(result).toHaveText(/^conversation-\d+$/);
  const original = await result.innerText();
  await page.getByTestId("message-input").fill("original message");
  await page.getByTestId("send-message").click();
  const draft = page.locator("[data-context='streaming-assistant']");
  await expect(draft).toHaveText("<first>");

  await page.getByTestId("create-conversation").click();
  const selected = page.locator("[data-context='conversation']");
  await expect(selected).not.toHaveText(original);
  await page.getByTestId("open-conversation-id").fill(original);
  await page.getByTestId("open-conversation").click();
  await expect(selected).toHaveText(original);
  await expect(draft).toBeEmpty();
  await expect(result).toHaveText("opened");

  await page.evaluate(() => document.dispatchEvent(new Event("release-second-chunk")));
  await expect(page.locator("body")).toHaveAttribute("data-send-settled", "yes");
  await expect(selected).toHaveText(original);
  await expect(page.locator("[data-context='messages']")).toHaveText("user:original message|assistant:<first> second");
  await expect(draft).toBeEmpty();
  await expect(result).toHaveText("opened");
  await expect(page.getByTestId("error")).toBeEmpty();
});

test("deleting during streaming prevents late content from returning to the view or audit", async ({ page }) => {
  await page.goto(origin);
  await expect(page.locator("[data-context='identity']")).toHaveText("signed-out");
  await page.getByTestId("tenant-id").fill("tenant-a");
  await page.getByTestId("user-id").fill("user-a");
  await page.getByTestId("sign-in").click();
  await page.getByTestId("create-conversation").click();
  const result = page.getByTestId("result");
  await expect(result).toHaveText(/^conversation-\d+$/);
  const original = await result.innerText();
  await page.getByTestId("message-input").fill("pending private message");
  await page.getByTestId("send-message").click();
  const draft = page.locator("[data-context='streaming-assistant']");
  await expect(draft).toHaveText("<first>");
  await page.getByTestId("delete-conversation").click();
  await expect(result).toHaveText("deleted");
  await expect(draft).toBeEmpty();
  await page.evaluate(() => document.dispatchEvent(new Event("release-second-chunk")));
  await expect(page.locator("body")).toHaveAttribute("data-send-settled", "yes");
  await expect(result).toHaveText("deleted");
  await expect(draft).toBeEmpty();
  await expect(page.getByTestId("error")).toBeEmpty();
  await page.getByTestId("open-conversation-id").fill(original);
  await page.getByTestId("open-conversation").click();
  await expect(page.getByTestId("audit-types")).toHaveText("conversation.created|conversation.message|conversation.deleted");
  await expect(page.getByTestId("audit-message-contents")).toHaveText("[deleted]");
  await expect(page.locator("[data-context='messages']")).toBeEmpty();
});
