/// <reference types="vite/client" />

// The application imports its stylesheets for their side effects only. The type
// checker still resolves those imports, so the stylesheets are declared as
// modules: without this, `tsc -b` (which the production build runs) reports an
// unresolved side-effect import for every stylesheet.
declare module "*.css";
