import assert from "node:assert/strict";
import { publishedPortalDestination } from "../src/lib/portal-destination";

const published = { status: "published" as const, slug: "mahakaal-darshan", url: "/packages/mahakaal-darshan" };

assert.equal(
  publishedPortalDestination(published, undefined, "http://localhost:5173"),
  "http://localhost:5174/packages/mahakaal-darshan",
);
assert.equal(
  publishedPortalDestination(published, undefined, "http://127.0.0.1:5173"),
  "http://127.0.0.1:5174/packages/mahakaal-darshan",
);
assert.equal(
  publishedPortalDestination(published, "https://portal.example.org", "https://crm.example.org"),
  "https://portal.example.org/packages/mahakaal-darshan",
);
assert.equal(publishedPortalDestination(published, undefined, "https://crm.example.org"), null,
  "Production must configure the real Portal origin");
assert.equal(publishedPortalDestination({...published,url:"https://malicious.test/phish"}, "https://portal.example.org", "https://crm.example.org"),null);
assert.equal(publishedPortalDestination({...published,url:"//malicious.test"}, "https://portal.example.org", "https://crm.example.org"),null);
assert.equal(publishedPortalDestination({...published,status:"Pending" as "published"}, "https://portal.example.org", "https://crm.example.org"),null);
assert.equal(publishedPortalDestination({...published,slug:"../admin"}, "https://portal.example.org", "https://crm.example.org"),null);
assert.equal(publishedPortalDestination(published,"http://portal.example.org","https://crm.example.org"),null);
assert.equal(publishedPortalDestination(published,"https://portal.example.org/path","https://crm.example.org"),null);
assert.equal(publishedPortalDestination(published,"https://username:pass@portal.example.org","https://crm.example.org"),null);
console.log("PASS: Successful server-published packages open only at trusted Portal URLs; drafts and redirect injection rejected.");
