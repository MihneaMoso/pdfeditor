/**
 * Application root.
 *
 * The workspace store is created once here and passed down; the shell is the
 * only component that talks to it directly.
 */

import { useMemo } from "react";

import { Shell } from "./shell.tsx";
import { createWorkspace } from "../features/documents/workspace.ts";

export function App() {
  const workspace = useMemo(() => createWorkspace(), []);
  return <Shell workspace={workspace} />;
}

export default App;
