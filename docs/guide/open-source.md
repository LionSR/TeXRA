# Open source

Read it, change it, build on it. TeXRA is free under the [Apache License 2.0](https://github.com/LionSR/TeXRA/blob/main/LICENSE). The [repository](https://github.com/LionSR/TeXRA) holds the desktop app, the VS Code extension, the terminal app and the libraries they are built on. [NOTICE](https://github.com/LionSR/TeXRA/blob/main/NOTICE) lists the third-party work it includes.

The optional [Slack connection](./desktop.md#slack) and [usage logging](./configuration.md#usage-logging) use servers we run, under the [Terms of Service](/terms).

## Repositories

Two libraries are published from the TeXRA repository, under the same license:

| Package                                                                             | Use it to                                                                   |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`@texra-ai/worldline`](https://github.com/LionSR/TeXRA/tree/main/packages/harness) | Build your own agents on TeXRA's runtime. See [Worldline](../worldline.md). |
| [`@texra-ai/llm`](https://github.com/LionSR/TeXRA/tree/main/packages/llm)           | Call models from several providers in one way                               |

The companion projects have their own repositories, under the MIT license:

| Repository                                                                     | Contents                                                                    |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [texra-scientific-skills](https://github.com/texra-ai/texra-scientific-skills) | Skills for scientific writing, peer review and figures                      |
| [texra-lean-skills](https://github.com/texra-ai/texra-lean-skills)             | Skills for Lean 4 and Mathlib                                               |
| [zotero-cleanup-skills](https://github.com/texra-ai/zotero-cleanup-skills)     | A skill and scripts that correct Zotero metadata                            |
| [mcp-server-mathematica](https://github.com/texra-ai/mcp-server-mathematica)   | An MCP server for a local Mathematica installation                          |
| [llm-zoo](https://github.com/texra-ai/llm-zoo)                                 | Prices, context windows and capabilities of models, as a TypeScript package |
| [texra-action](https://github.com/texra-ai/texra-action)                       | The action behind [GitHub code review](./code-review.md)                    |

[Customizing](./customizing.md) explains how to add skills and plugins.

To report a bug or contribute, open an issue or a pull request in the project's repository. You can also support the work through [GitHub Sponsors](https://github.com/sponsors/texra-ai) or [Buy Me a Coffee](https://buymeacoffee.com/texra.ai).

## Citation

If TeXRA helped your research, please cite the position paper behind it. The arXiv version is titled _Can Theoretical Physics Research Benefit from Language Agents?_

```bibtex
@inproceedings{lu2026theoretical,
  title     = {Position: {LLM} for Physics Research Requires Domain-Specialized Training and Tooling},
  author    = {Lu, Sirui and Jin, Zhijing and Zhang, Terry Jingchen and Kos, Pavel and Cirac, Juan Ignacio and Sch{\"o}lkopf, Bernhard},
  booktitle = {Proceedings of the 43rd International Conference on Machine Learning},
  series    = {Proceedings of Machine Learning Research},
  volume    = {306},
  pages     = {171388--171407},
  year      = {2026},
  url       = {https://proceedings.mlr.press/v306/lu26av.html},
  eprint    = {2506.06214},
  archivePrefix = {arXiv}
}
```

[Work produced with TeXRA](../work-using-texra.md) lists papers and Lean projects. To add yours, open a pull request or write to [contact@texra.ai](mailto:contact@texra.ai).
