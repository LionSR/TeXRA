# Quick start

Watch several agents settle one question. It takes about five minutes, once TeXRA is [installed and connected to a model](./installation.md).

## 1. Ask

Open any folder in the desktop app or VS Code, choose **New task**, and paste this:

```text
Is n² + n + 41 prime for every whole number n? Use three agents that do not see each other's work: one tries to prove it, one tries to refute it, and one computes. Then compare what they found.
```

In a terminal, run `texra` in the folder and paste the same text.

## 2. Watch

The agents appear under your task. Select one to read what it is doing.

<AppShot name="first" :beats="4" :height="470" alt="The question about n² + n + 41 in the app: one agent proves, one refutes, one computes, and the answer is that it fails at n = 40." />

You should get a clear answer: it fails at n = 40, where the value is 1681 = 41 × 41.

## 3. Push back

Send another message, while it works or after:

```text
Which n below 1000 give primes? Plot how the share changes with n.
```

## 4. Use your own files

Name a file and say what must not change:

```text
Check every derivation in main.tex. Fix sign errors, and keep the notation and citations as they are. List what you changed.
```

By default the assistant edits files and runs commands without asking. To approve each one, set **Settings → General → Approval** to **Ask**. Commit your files first, so that `git diff` shows every change and you can undo it.

## Next

- [Put more agents on it](./agents.md), or give them a long task and let them run
- [Prove it in Lean](./lean.md)
- [Give your project its own rules](./customizing.md)
