# Slack for TeXRA Desktop

The Slack app serves one Bot per connected member. A workspace has a shared bot token. Each member has a separate user token and one connected computer. Desktop runs the conversation and presents approvals. The relay has no model credentials, project access or telemetry identifier.

## Deploy the relay

Deploy the relay before updating Desktop. File buttons carry the original
Slack event ID so a later click can use that event's thread and expiry.

1. Apply the private `slack_mailbox`, `slack_personal_access` and `slack_thread_replies` migrations in that order. The database needs Vault, Realtime, `pg_net` and `pg_cron`. Check that the `slack` tables use RLS, only the service role has access to the Slack RPCs, and the `texra-slack-expiry` job is active. No change to Supabase Auth is needed.
2. Register an internal Slack app in the target workspace. Set `SLACK_APP_ID`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET` as Edge Function secrets. Keep their values out of the manifest and repository.
3. Deploy the `slack` function from the repository root with the Supabase connector or CLI. Select the same project that serves the TeXRA Cloud domain. The function verifies Slack signatures, browser state, single-use codes and device credentials itself.

   ```sh
   supabase functions deploy slack --remote="$SUPABASE_PROJECT_REF" --no-verify-jwt --use-api
   ```

4. Save the [Slack app manifest](../../supabase/functions/slack/manifest.json) in the app settings. The function reads its OAuth callback and scopes from this file. Confirm that Slack verifies the Events URL. Interactivity uses the same URL. Keep the [Slack MCP server](https://docs.slack.dev/ai/slack-mcp-server/) enabled for personal tools.
5. Connect from **TeXRA Desktop → Settings → Slack**. After a scope change, choose **Reconnect** so that the browser returns to the computer that started the connection. For private searches Slack may require separate member consent.

## Verify the connection

A request to `/install` without a challenge and port should return 400. An unsigned POST to `/events` and an unauthenticated POST to `/next` should return 401. Use a test workspace for messages. A DM and a channel mention should each reach Bot and receive replies in their own threads. Verify that a different member cannot approve an action, that a cancelled draft stays unsent, and that a shared conversation cannot retrieve a DM.

- Open **Bot** above Projects. Send a DM and a follow-up from the desktop. Both should appear in the same conversation. Only the reply to the DM should reach Slack. Send two more DMs in quick succession and verify that each answer lands in its own Slack thread.
- Quit after both DMs have reached the desktop but before the model replies. Reopen TeXRA and check that each thread receives its own answer, including when the background service finished the work while the app was closed.
- On macOS, close the window and ask Bot to search Slack. Start a send to a test account, leave the review pending for more than ten minutes and approve it in Slack. Check that the message is sent once and the window stays hidden.
- Ask for a draft in an older DM thread and cancel it there. The button should close the pending request in the main conversation. Check that the recipient receives nothing.
- Open a channel conversation from **Bot history**, then select **Bot** and confirm that the original conversation opens.
- In a channel thread, make a decision about a draft and ask Bot to record it. From a DM, ask what you decided and request the original link. Check that the link opens the right message, that Bot distinguishes the decision from its own suggestions, and that the DM reply stays private.
- Mention the bot after a message in a channel. With personal access enabled, the desktop requests up to six messages through Slack MCP, ending at the mention's timestamp. A request inside a thread reads that thread. Check that the member can continue without another mention, that unrelated channel messages stay out of the mailbox and that a repeated mention produces one turn.
- Upload a screenshot and ask about its contents. Check that shared conversations can retrieve only Slack-hosted images in that channel. Open the source in TeXRA and verify that it leads to the original message.
- Delegate work to a project. Check that the button in Slack opens the right task in that project.
- Request two different files in successive DMs. Restart Desktop and use the first file's **Send** button. Confirm that only that file reaches the first thread. Edit the second file locally and check that its old button reports the change.

Check the mailbox tables using counts. Delivered events have a null body. Receipts expire after 24 hours. The followed thread addresses contain no message content and are removed with the mailbox. An undelivered message can trigger one offline notice after five minutes. Pending browser exchanges expire after five minutes. Disconnecting removes that member's token and mailbox. Uninstalling the Slack app removes the workspace connections.

For a failed deployment, redeploy the last compatible function and manifest together. Keep the private database migrations and connected mailboxes in place. If the callback or requested scopes changed, reconnect from Desktop.
