// J-106 slice: a product repository like tjgionet/tictactoe, as its product owner left it (graph.md and one PRD),
// shared by the tests in this folder. Locked once merged (ADR-0005).
export const PRODUCT = "tjgionet/tictactoe";
export const FACTORY = "tjgionet/minimum-viable-factory";
export const PRD_PATH = "prd/PRD-001-tic-tac-toe-for-kids.md";

export const GRAPH = [
  "# Graph",
  "",
  "The product's PRD graph. Status is a cache: the factory's proof query decides what is proven.",
  "",
  "## Outcomes",
  "",
  "| ID | Outcome | Factory outcome |",
  "|---|---|---|",
  `| [PRD-001](${PRD_PATH}) | Tic Tac Toe for Kids | outcomes/tic-tac-toe.md |`,
  "",
  "## Jobs",
  "",
  "| Job | Title | Requires | Anchors | Status |",
  "|---|---|---|---|---|",
  "| J-1 | Scaffold project structure | | `index.html`, `src/` | open |",
  "| J-2 | Render a 3×3 game board | J-1 | `src/`, `index.html` | proven |",
  "| J-3 | Player move | J-2 | `src/` | open |",
  "",
].join("\n");

export const PRD = [
  "# PRD-001: Tic Tac Toe for Kids",
  "",
  "## Done when",
  "- A child can start a new game with a single tap",
  "",
  "## Jobs",
  "",
  "### J-1 Scaffold project structure",
  "Requires: none. Anchors: `index.html`, `src/`.",
  "",
  "- A developer can run the app locally with a single command",
  "- The project has an index.html, a main entry point, and a CSS file at known paths",
  "",
  "### J-2 Render a 3×3 game board",
  "Requires: J-1. Anchors: `src/`, `index.html`.",
  "",
  "- Nine cells are displayed in a 3×3 grid",
  "",
  "### J-3 Player move",
  "Requires: J-2. Anchors: `src/`.",
  "",
  "- Tapping an empty cell marks it with X",
  "",
].join("\n");

export const BASE = "a".repeat(40);
