// bot/index.ts, creates the teams app + storage, nothing else lives here
import { TokenCredentials } from "@microsoft/teams.api";
import { App } from "@microsoft/teams.apps";
import { LocalStorage } from "@microsoft/teams.common";
import { ManagedIdentityCredential } from "@azure/identity";
import config from "../config";

export const storage = new LocalStorage();

const tokenCredentials: TokenCredentials = {
  clientId: process.env.CLIENT_ID || "",
  token: async (scope, tenantId) => {
    const mic = new ManagedIdentityCredential({ clientId: process.env.CLIENT_ID });
    const scopes = Array.isArray(scope) ? scope : [scope];
    const tok = await mic.getToken(scopes, { tenantId });
    return tok.token;
  },
};

export const app = config.MicrosoftAppType === "UserAssignedMsi"
  ? new App({ ...tokenCredentials, storage}) 
  : new App({storage});