# Troubleshooting

Start here, if you have the terminal app. It reports what is missing and how to fix it:

```bash
texra doctor
```

Still stuck? Write to [contact@texra.ai](mailto:contact@texra.ai) or [report a problem](#report-a-problem).

## No model is available

- Check that the provider shows **Key set** or **Env** under **Settings → Models → API keys**, or that you are signed in under **Subscriptions**. In the terminal, run `texra models list`.
- If the model is missing from the picker, turn it on under **Settings → Models → Models**.
- If you changed a key in the environment and nothing happened, check for a saved key. [Saved keys are used first](./installation.md#setting-up-api-keys).

## The provider rejects a request

- **Invalid key:** enter the key again, and check that it is active on the provider's site.
- **Wrong region:** Kimi/Moonshot and MiniMax keys work only in the region that issued them. Expand the provider under **Settings → Models → API keys** and check its China region switch. For Kimi/Moonshot it is on by default.
- **Quota or billing:** check your balance and limits with the provider.
- **Subscription limit:** the task [continues by itself](./models.md#limits) after the limit resets.
- **Network errors:** check that your firewall or proxy allows the provider's API. TeXRA [retries](./configuration.md#common-settings) a failed request twice by default, and shows when.

After you fix the problem, choose **Try again** under the error, or enter `/retry` in the terminal. The task goes on from where it stopped.

## LaTeX does not compile

1. Compile the document yourself with `latexmk -pdf main.tex`. If that fails too, fix the document or install the missing package first.
2. Run `texra doctor`, or open **Settings → LaTeX → Dependencies**, to see which tools TeXRA finds.
3. If an installed tool is not found, make sure its folder is on your `PATH`, then restart TeXRA. An app opened from the Dock or a menu may not see the `PATH` set in your shell. TeXRA also searches the usual Homebrew, TeX Live, MacTeX and MiKTeX folders.

If only the marked-changes PDF of an edit fails, set **Math markup in diffs** to `whole` or `off` under **Settings → LaTeX → Compile & diff**. If it times out, raise **latexdiff timeout** in the terminal's `/config`.

On Windows, `latexdiff` needs Perl. TeX Live includes it. With MiKTeX, install [Strawberry Perl](https://strawberryperl.com/).

## Figures are not read

- Choose a model that accepts images.
- For PDF figures, some models also need [Ghostscript and an image tool](./writing.md#set-up-latex) on your computer.

## A setting has no effect

Run `texra doctor` in the project folder and read the **Config** row. A project file can override your own setting, and [some keys are ignored there](./configuration.md#settings-files).

## The extension does not load

1. Check that VS Code is version 1.125 or newer.
2. If the window is in Restricted Mode, [trust the folder](./vscode.md#open-texra). TeXRA is turned off until you do.
3. Open the **Output** panel and select **TeXRA** to read the log.
4. Reinstall the extension.

## npm reports `EACCES`

Your Node.js installation needs administrator rights for global packages. Use a version manager such as [nvm](https://github.com/nvm-sh/nvm) or [fnm](https://github.com/Schniz/fnm), then install again.

## Report a problem

Open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues), or write to [contact@texra.ai](mailto:contact@texra.ai) if it is private. Include your operating system, the TeXRA version, the steps to reproduce it, and:

- the output of `texra doctor`;
- for a problem in one task, **Copy diagnostics** from the task's menu in VS Code or the desktop app;
- the log: **TeXRA** in VS Code's Output panel, or **View → Show Logs** in the desktop app.

If we ask for the exact model requests, set `"texra.debug.saveModelIO": true` in a [settings file](./configuration.md#settings-files) and repeat the task. **Open task folder** in the task's menu shows the saved files. They contain your prompts and documents, so read them before you share them, and turn the setting off afterwards.
