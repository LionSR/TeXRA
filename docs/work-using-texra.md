# Made with TeXRA

Papers, proofs and code that researchers made with TeXRA. Yours can be next: find an open problem on [Delphi.science](https://delphi.science).

<div class="works">
<a href="https://arxiv.org/abs/2607.07857"><img src="/work/tnlean.webp" alt="First page of the paper on formalizing tensor network theory" /><b>Tensor networks, in Lean</b>A 227,000-line Lean library.</a>
<a href="https://arxiv.org/abs/2510.20728"><img src="/work/codes.webp" alt="First page of the paper on quantum codes" /><b>New quantum codes</b>14,116 codes, certified in Lean.</a>
<a href="https://arxiv.org/abs/2506.06214"><img src="/work/physics.webp" alt="First page of the paper on language agents in physics" /><b>Agents for physics</b>The position paper behind TeXRA.</a>
</div>

## Projects

- [**TNLean**](https://github.com/LionSR/TNLean): Lean 4 formalization of
  tensor-network theory, including matrix-product states and their canonical
  forms.
- [**QICLean**](https://github.com/LionSR/QICLean): quantum information in
  Lean 4.
- [**gaussianx**](https://github.com/LionSR/gaussianx): JAX library for quantum
  many-body physics with Gaussian and non-Gaussian variational states.
- [**MIPStarRE**](https://github.com/LionSR/MIPStarRE): Lean formalization of
  mathematics around MIP<sup>*</sup> = RE.

## Papers

- [**Can Theoretical Physics Research Benefit from Language Agents?**](https://arxiv.org/abs/2506.06214),
  Sirui Lu, Zhijing Jin, Terry Jingchen Zhang, Pavel Kos, J. Ignacio Cirac, and
  Bernhard Schölkopf. The position paper behind TeXRA, published at ICML 2026 as
  [Position: LLM for Physics Research Requires Domain-Specialized Training and Tooling](https://proceedings.mlr.press/v306/lu26av.html).
- [**Co-Designing Quantum Codes with Transversal Diagonal Gates via Multi-Agent Systems**](https://arxiv.org/abs/2510.20728),
  Xi He, Sirui Lu, and Bei Zeng (2025).
- [**Multi-agent Autoformalization of Tensor Network Theory**](https://arxiv.org/abs/2607.07857),
  Sirui Lu, Erickson Tjoa, and J. Ignacio Cirac (2026). The paper behind
  [TNLean](https://github.com/LionSR/TNLean).
- [**Agentic Publication Protocol: An Attempt to Modernize Scientific Publication**](https://arxiv.org/abs/2606.27386),
  Sirui Lu and Xiao-Liang Qi (2026).
- [**Bidirectional Decoding for Concatenated Quantum Hamming Codes**](https://arxiv.org/abs/2601.09131),
  Chao Zhang, Zipeng Wu, Jiahui Wu, and Shilin Huang (2026).
- [**Quantum computer architecture with ions in tweezer arrays**](https://arxiv.org/abs/2606.27249),
  Benjamin F. Schiffer, Christopher Monroe, Peter Zoller, and J. Ignacio Cirac
  (2026).

## Cite TeXRA {#citation}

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

## Open source {#open-source}

TeXRA is free under the [Apache License 2.0](https://github.com/LionSR/TeXRA/blob/main/LICENSE). The [repository](https://github.com/LionSR/TeXRA) holds the three apps and the two libraries they are built on, [`@texra-ai/worldline`](./worldline.md) and [`@texra-ai/llm`](./api/model-layer.md). [NOTICE](https://github.com/LionSR/TeXRA/blob/main/NOTICE) lists the third-party work it includes.

The companion projects have their own repositories, under the MIT license:

| Repository                                                                     | Contents                                                                    |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [texra-scientific-skills](https://github.com/texra-ai/texra-scientific-skills) | Skills for scientific writing, peer review and figures                      |
| [texra-lean-skills](https://github.com/texra-ai/texra-lean-skills)             | Skills for Lean 4 and Mathlib                                               |
| [zotero-cleanup-skills](https://github.com/texra-ai/zotero-cleanup-skills)     | A skill and scripts that correct Zotero metadata                            |
| [mcp-server-mathematica](https://github.com/texra-ai/mcp-server-mathematica)   | An MCP server for a local Mathematica installation                          |
| [llm-zoo](https://github.com/texra-ai/llm-zoo)                                 | Prices, context windows and capabilities of models, as a TypeScript package |
| [texra-action](https://github.com/texra-ai/texra-action)                       | The action behind [GitHub code review](./guide/code-review.md)              |

You can support the work through [GitHub Sponsors](https://github.com/sponsors/texra-ai) or [Buy Me a Coffee](https://buymeacoffee.com/texra.ai).

## Add yours

Open a pull request on the [TeXRA repository](https://github.com/LionSR/TeXRA), or write to [contact@texra.ai](mailto:contact@texra.ai).
