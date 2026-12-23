// Only reviewed operations are compiled into the Portal. No runtime registry,
// credentials, local applications or user-provided server definitions.
import office from "./office.mjs";
import projects from "./projects.mjs";
import commerce from "./commerce.mjs";
import engineering from "./engineering.mjs";
import communication from "./communication.mjs";
import media from "./media.mjs";
import entra from "./entra.mjs";
import teams from "./teams.mjs";
import enterprise from "./enterprise.mjs";
import planning from "./planning.mjs";
import sales from "./sales.mjs";
import publishing from "./publishing.mjs";
import operations from "./operations-services.mjs";

export const catalog = [
  ...office, entra, teams, ...projects, ...commerce, ...engineering, ...communication, ...media,
  ...enterprise, ...planning, ...sales, ...publishing, ...operations,
];
