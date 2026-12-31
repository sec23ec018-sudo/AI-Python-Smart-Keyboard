/**
 * Unit tests for the SkillRack visible-page progress extractor (600-point tracker).
 * Proves values come only from visible page text and are never fabricated.
 *
 * Run with: node extension/tests/test_skillrack_progress.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

const source = fs.readFileSync("extension/adapters/skillrack-progress.js", "utf8");

function extractFrom({
  hostname = "www.skillrack.com",
  href = "https://www.skillrack.com/faces/candidate/index.xhtml",
  bodyText = ""
} = {}) {
  const sandbox = {
    console,
    window: { location: { hostname, href } },
    document: { body: { innerText: bodyText } }
  };
  vm.runInNewContext(source, sandbox);
  return {
    result: sandbox.window.PyKeySkillRackProgress.extract(),
    api: sandbox.window.PyKeySkillRackProgress
  };
}

// 1. Non-SkillRack pages never report progress.
{
  const { result } = extractFrom({ hostname: "127.0.0.1", bodyText: "Points : 700" });
  assert.strictEqual(result.available, false);
  assert.strictEqual(result.reason, "not_skillrack_page");
  assert.strictEqual(result.points, null);
  assert.strictEqual(result.milestoneReached, null);
  assert.strictEqual(result.targetPoints, 600);
}

// 2. Typical visible SkillRack profile text.
{
  const { result } = extractFrom({
    bodyText: "SkillRack\nStudent Profile\nPoints : 450\nPrograms Completed: 120\nPending Programs: 30\n"
  });
  assert.strictEqual(result.available, true);
  assert.strictEqual(result.platform, "skillrack");
  assert.strictEqual(result.targetPoints, 600);
  assert.strictEqual(result.points, 450);
  assert.strictEqual(result.milestoneReached, false);
  assert.strictEqual(result.completedPrograms, 120);
  assert.strictEqual(result.pendingPrograms, 30);
  assert.strictEqual(result.totalPrograms, null);
  assert.strictEqual(result.pendingProgramsDerived, false);
  assert.ok(result.evidence.points.includes("Points : 450"));
  assert.ok(result.evidence.programs.includes("Programs Completed"));
  assert.strictEqual(result.capturedFromVisiblePage, true);
  assert.ok(!Number.isNaN(Date.parse(result.capturedAt)));
  assert.ok(result.sourceUrl.includes("skillrack.com"));
}

// 3. Milestone detection at the exact 600 boundary (and above).
{
  assert.strictEqual(
    extractFrom({ bodyText: "Total Points = 600" }).result.milestoneReached,
    true
  );
  const above = extractFrom({ bodyText: "Points: 640" }).result;
  assert.strictEqual(above.points, 640);
  assert.strictEqual(above.milestoneReached, true);
  const below = extractFrom({ bodyText: "Earned 599 points so far" }).result;
  assert.strictEqual(below.points, 599);
  assert.strictEqual(below.milestoneReached, false);
}

// 4. Zero points is real data, not missing data.
{
  const { result } = extractFrom({ bodyText: "Points : 0" });
  assert.strictEqual(result.available, true);
  assert.strictEqual(result.points, 0);
  assert.strictEqual(result.milestoneReached, false);
}

// 5. Completed/pending program counts are distinct; derived pending is flagged.
{
  const ratio = extractFrom({ bodyText: "Progress\n18 / 50 programs\n" }).result;
  assert.strictEqual(ratio.completedPrograms, 18);
  assert.strictEqual(ratio.totalPrograms, 50);
  assert.strictEqual(ratio.pendingPrograms, 32);
  assert.strictEqual(ratio.pendingProgramsDerived, true);

  const solved = extractFrom({ bodyText: "Programs Solved: 75" }).result;
  assert.strictEqual(solved.completedPrograms, 75);
  assert.strictEqual(solved.pendingPrograms, null);
  assert.strictEqual(solved.pendingProgramsDerived, false);

  const pending = extractFrom({ bodyText: "Pending: 12" }).result;
  assert.strictEqual(pending.pendingPrograms, 12);
  assert.strictEqual(pending.completedPrograms, null);
  assert.strictEqual(pending.totalPrograms, null);
}

// 6. No visible progress data -> unavailable, never guessed.
{
  const noData = extractFrom({
    bodyText: "ProgramID- 2732 SKILLRACK\nInsert the missing lines of code so that the program prints the product."
  }).result;
  assert.strictEqual(noData.available, false);
  assert.strictEqual(noData.reason, "points_not_visible");
  assert.strictEqual(noData.points, null);
  assert.strictEqual(noData.milestoneReached, null);

  const empty = extractFrom({ bodyText: "   " }).result;
  assert.strictEqual(empty.available, false);
  assert.strictEqual(empty.reason, "no_visible_text");
  assert.strictEqual(empty.points, null);
}

// 7. Implausible/out-of-range numbers are ignored rather than reported as progress.
{
  const { result } = extractFrom({ bodyText: "Points : 999999" });
  assert.strictEqual(result.points, null);
  assert.strictEqual(result.milestoneReached, null);
  assert.strictEqual(result.available, false);
}

// 8. Labels that are not a points total are not misread.
{
  const { api } = extractFrom({ bodyText: "" });
  assert.strictEqual(api.parsePoints("Max execution time limit: 5000 millisecs").value, null);
  assert.strictEqual(api.parsePoints("ProgramID- 2732 SKILLRACK").value, null);
  assert.strictEqual(api.parsePoints("Boundary Conditions: 1 <= N <= 10").value, null);
  assert.strictEqual(api.parsePoints("Points : 275").value, 275);
  assert.strictEqual(api.parsePoints("Current Points = 50").value, 50);
}

console.log("All SkillRack 600-point progress extraction tests PASSED");