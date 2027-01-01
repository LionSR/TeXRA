/**
 * KaTeX macros for LaTeX shortcuts in markdown rendered to HTML
 * (progress view, HTML chat export).
 */

/** `\<prefix><name>` for `\<command>{<name>}`, for each of `names`. */
const wrapped = (command: string, names: readonly string[], prefix = '') =>
  Object.fromEntries(
    names.map((name) => [`\\${prefix}${name}`, `\\${command}{${name}}`]),
  );

const SUBSCRIPTS =
  'tot sys bath const data model prior target aux eq st exc hkp nadi adi accept class decoder discrete diss encoder FFN full head irr Ito mar nc observed Output PE pool pos rev Strat window';
const OPERATORS =
  'tr Tr sign Cov Unif Bern ReLU Concat Skip Upsample Softmax Conv BatchNorm LayerNorm MaxPool AdaLN Attention Cat Dropout MultiHead TransformerEncoder argmax argmin argsort sort';

export const katexMacros = Object.freeze({
  // A reference inside math reads as its label; KaTeX numbers nothing.
  '\\ref': '\\text{#1}',
  '\\cref': '\\text{#1}',
  '\\eqref': '(\\text{#1})',

  // Calculus shortcuts
  '\\der': '\\partial',
  '\\na': '\\nabla',
  '\\dd': '\\mathrm{d}',

  // Arrow shortcuts
  '\\ra': '\\rightarrow',
  '\\lar': '\\leftarrow',
  '\\lra': '\\leftrightarrow',
  '\\Ra': '\\Rightarrow',
  '\\La': '\\Leftarrow',
  '\\LRa': '\\Leftrightarrow',

  // Common Greek letter shortcuts
  '\\al': '\\alpha',
  '\\bt': '\\beta',
  '\\ga': '\\gamma',
  '\\de': '\\delta',
  '\\eps': '\\epsilon',
  '\\ta': '\\theta',
  '\\la': '\\lambda',
  '\\sg': '\\sigma',
  '\\om': '\\omega',
  '\\Om': '\\Omega',
  '\\Ga': '\\Gamma',
  '\\De': '\\Delta',
  '\\Sig': '\\Sigma',
  '\\vphi': '\\varphi',
  '\\ze': '\\zeta',
  '\\io': '\\iota',
  '\\ka': '\\kappa',
  '\\ups': '\\upsilon',
  '\\Ta': '\\Theta',

  // Single-letter shortcut variables
  '\\M': 'M',
  '\\N': 'N',
  // '\S' would override KaTeX's built-in section sign, so S uses '\sS'.
  '\\sS': 'S',
  '\\t': 't',
  '\\x': 'x',
  // Common math operators
  '\\ha': '\\frac{1}{2}',
  '\\Id': '\\mathds{1}',
  '\\ddt': '\\frac{\\partial}{\\partial t}',
  '\\ddx': '\\frac{\\partial}{\\partial x}',
  '\\ddS': '\\mathrm{d}S',
  '\\ddbeta': '\\mathrm{d}\\beta',
  '\\ddbx': '\\mathrm{d}\\mathbf{x}',
  '\\ddbz': '\\mathrm{d}\\mathbf{z}',
  '\\ddbze': '\\mathrm{d}\\boldsymbol{\\zeta}',
  '\\ddbxi': '\\mathrm{d}\\boldsymbol{\\xi}',
  '\\ddtau': '\\mathrm{d}\\tau',
  '\\ddttau': '\\mathrm{d}\\tilde{\\tau}',
  '\\nn': '\\nonumber',
  '\\da': '\\dagger',

  // Bold symbols
  '\\bzero': '\\boldsymbol{0}',
  '\\bone': '\\boldsymbol{1}',
  '\\bna': '\\boldsymbol{\\nabla}',
  '\\bSig': '\\boldsymbol{\\Sigma}',
  '\\bsg': '\\boldsymbol{\\sigma}',
  '\\bal': '\\boldsymbol{\\alpha}',
  '\\bbt': '\\boldsymbol{\\beta}',
  '\\bga': '\\boldsymbol{\\gamma}',
  '\\beps': '\\boldsymbol{\\epsilon}',
  '\\bze': '\\boldsymbol{\\zeta}',
  '\\bxi': '\\boldsymbol{\\xi}',
  '\\bet': '\\boldsymbol{\\eta}',
  '\\bmu': '\\boldsymbol{\\mu}',
  '\\bnu': '\\boldsymbol{\\nu}',
  '\\bom': '\\boldsymbol{\\omega}',
  '\\bphi': '\\boldsymbol{\\phi}',
  '\\bvphi': '\\boldsymbol{\\varphi}',
  '\\bpsi': '\\boldsymbol{\\psi}',
  '\\bchi': '\\boldsymbol{\\chi}',
  '\\bpi': '\\boldsymbol{\\pi}',
  '\\brho': '\\boldsymbol{\\rho}',
  '\\btau': '\\boldsymbol{\\tau}',
  '\\bla': '\\boldsymbol{\\lambda}',
  '\\bGa': '\\boldsymbol{\\Gamma}',
  '\\bLa': '\\boldsymbol{\\Lambda}',
  '\\bta': '\\boldsymbol{\\theta}',

  // Letters in a font or under an accent. '\bf' is not among them: as a
  // settings macro it overrides KaTeX's legacy bold switch globally
  // (`{\bf x}` would expand to `\mathbf{f}x`), so bold f is '\bbf'.
  ...wrapped('mathcal', [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], 'c'),
  ...wrapped('mathbb', [...'CEINPQRTVZ'], 'e'),
  ...wrapped('mathbf', [...'abcdeghjnpqrsuvwxyzABCDEFGIJKMQRUVWXYZ'], 'b'),
  ...wrapped('vec', [...'pqvxyz'], 'v'),
  ...wrapped('tilde', [...'pqvxzBFJMPTZ'], 't'),
  ...wrapped('hat', [...'FHP'], 'h'),
  '\\bbf': '\\mathbf{f}',

  // Tilde shortcuts
  '\\tga': '\\tilde{\\gamma}',
  '\\tphi': '\\tilde{\\phi}',
  '\\tpsi': '\\tilde{\\psi}',
  '\\tSig': '\\tilde{\\Sigma}',
  '\\tla': '\\tilde{\\lambda}',
  '\\tmu': '\\tilde{\\mu}',
  '\\tze': '\\tilde{\\zeta}',

  // Hat shortcuts
  '\\hsg': '\\hat{\\sigma}',
  '\\hSig': '\\hat{\\Sigma}',
  '\\hrho': '\\hat{\\rho}',
  '\\hpi': '\\hat{\\pi}',

  // Bar shortcuts
  '\\barH': '\\bar{H}',
  '\\barS': '\\bar{S}',
  '\\barrho': '\\bar{\\rho}',
  '\\baral': '\\bar{\\alpha}',
  '\\barbv': '\\bar{\\mathbf{v}}',

  // Special shortcuts
  '\\tauf': '\\tau_f',
  '\\tf': 't_f',
  '\\sha': '\\frac{1}{\\sqrt{2}}',
  '\\tzero': '\\tilde{0}',
  '\\tone': '\\tilde{1}',
  '\\tit': '\\tilde{t}',
  '\\tif': '\\tilde{f}',

  // Physics and thermodynamics
  '\\effH': 'H^{\\text{eff}}',
  '\\ceffH': '\\mathcal{H}^{\\text{eff}}',
  '\\peq': 'p^{\\text{eq}}',
  '\\qeq': 'q^{\\text{eq}}',
  '\\pst': 'p^{\\text{st}}',
  '\\qst': 'q^{\\text{st}}',
  '\\rhoeq': '\\rho^{\\text{eq}}',
  '\\rhost': '\\rho^{\\text{st}}',

  // Tilde
  '\\ttau': '\\tilde{\\tau}',
  '\\trho': '\\tilde{\\rho}',
  '\\ttf': '\\tilde{t}_f',
  '\\ttauf': '\\tilde{\\tau}_f',
  '\\wtit': '\\widetilde{t}',

  // More special symbols
  '\\bksl': '\\backslash',
  '\\nimplies': '\\not\\implies',
  '\\bdiv': '\\text{div}',
  '\\dddt': '\\frac{\\mathrm{d}}{\\mathrm{d} t}',

  // Tilde with bold
  '\\tbx': '\\tilde{\\mathbf{x}}',
  '\\tbz': '\\tilde{\\mathbf{z}}',
  '\\tbM': '\\tilde{\\mathbf{M}}',
  '\\tbze': '\\tilde{\\boldsymbol{\\zeta}}',
  '\\tbga': '\\tilde{\\boldsymbol{\\gamma}}',
  '\\tbGa': '\\tilde{\\boldsymbol{\\Gamma}}',
  '\\tbT': '\\tilde{\\mathbf{T}}',
  '\\tbX': '\\tilde{\\mathbf{X}}',
  '\\tba': '\\tilde{\\mathbf{a}}',
  '\\tbeta': '\\tilde{\\boldsymbol{\\eta}}',
  '\\tbla': '\\tilde{\\boldsymbol{\\lambda}}',
  '\\tbp': '\\tilde{\\mathbf{p}}',
  '\\tbpi': '\\tilde{\\boldsymbol{\\pi}}',
  '\\tbv': '\\tilde{\\mathbf{v}}',
  '\\tbw': '\\tilde{\\mathbf{w}}',
  '\\tbxi': '\\tilde{\\boldsymbol{\\xi}}',

  // Hat with bold
  '\\hbn': '\\hat{\\mathbf{n}}',
  '\\hbv': '\\hat{\\mathbf{v}}',
  '\\hbze': '\\hat{\\boldsymbol{\\zeta}}',

  // Tilde mathcal
  '\\tcH': '\\tilde{\\mathcal{H}}',
  '\\tcS': '\\tilde{\\mathcal{S}}',
  '\\tcW': '\\tilde{\\mathcal{W}}',
  '\\tcQ': '\\tilde{\\mathcal{Q}}',

  ...wrapped('text', SUBSCRIPTS.split(' ')),
  ...wrapped('operatorname', OPERATORS.split(' ')),

  // KaTeX has no '\label' function; consume the argument and emit nothing
  // so the max-style '\label{eqn:}' destination renders like LaTeX (labels
  // produce no visible output) instead of erroring as an unknown command.
  '\\label': (context: { consumeArg: () => unknown }) => {
    context.consumeArg();
    return '';
  },
});
