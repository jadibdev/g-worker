import { GoogleOAuthClient } from '@plaintextops/adk';
import readline from 'readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

async function run() {
  const authClient = new GoogleOAuthClient();
  
  // Use the scopes defined in the client (which now includes Sheets)
  const url = authClient.getAuthUrl(authClient.SCOPES);
  
  console.log("=== Action Layer Re-Authentication ===");
  console.log("We need to add Google Sheets permissions to the agent.");
  console.log("\n1. Click this exact link to re-authorize the agent:");
  console.log(url);
  console.log("\n2. Google will give you an authorization code.");
  
  rl.question("\nPaste the authorization code here: ", async (code) => {
    try {
      const tokens = await authClient.getTokensFromCode(code.trim());
      console.log("\n✅ SUCCESS! Replace your old GOOGLE_REFRESH_TOKEN in .env with this new one:");
      console.log(`GOOGLE_REFRESH_TOKEN="${tokens.refresh_token}"\n`);
    } catch (e) {
      console.error("\n❌ Auth Failed:", e.message);
    }
    rl.close();
  });
}

run();
