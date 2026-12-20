import { relative, resolve, sep } from 'node:path';

// Transform only these presentation literals before JSX compilation. In particular,
// Kilo sign-in is still Kilo sign-in, not a FlatClaw login or a terms substitute.
const welcome = '<img className="flatclaw-welcome" src="./evaluation-brand.svg" alt="FlatClaw" />';
const pages = new Map([
  ['shell/src/web/account/onboarding/WelcomeStep.tsx', [
    ['<KiloWelcomeLogo className="text-foreground mb-0" sizeClassName="size-16" />', welcome],
    ['Welcome to Kilo', 'Welcome to FlatCoworker'],
    ['Your agentic workspace for code, data, and models', 'This evaluation uses Kilo Desktop by Anaconda, Inc. Review its terms before continuing.'],
  ]],
  ['work-sessions/src/web/home/WelcomeHeadline.tsx', [
    ['<KiloWelcomeLogo lottieEnabled={lottieEnabled} />', '<img className="flatclaw-home" src="./evaluation-brand.svg" alt="FlatClaw" />'],
  ]],
  ['work-sessions/src/web/workspaces/onboarding/WorkspaceStep.tsx', [
    ['<KiloLogo />', '<img src="./evaluation-mark.svg" alt="" />'],
    ['\n\t\t\t\t\tKilo\n', '\n\t\t\t\t\tFlatCoworker\n'],
    ['Kilo reads and edits', 'The agent reads and edits'],
  ]],
  ['work-sessions/src/web/workspaces/onboarding/workspace-step.tsx', [
    ['Point Kilo at the folders you want the agent to work in.', 'Choose the folders you want the agent to work in.'],
  ]],
  ['shell/src/web/account/onboarding/steps.tsx', [
    ['"Sign in to Kilo"', '"Optional account sign-in"'],
    ["Frontier models, credits, and your team's settings are ready to use.", 'Your Kilo account is connected.'],
    ["One account for frontier models, credits, and your team's settings. You can skip this and connect later from Settings → AI Providers.",
      'Choose Skip for FlatClaw Gateway or a different provider. You can manage connections in Settings → AI Providers.'],
  ]],
  ['shell/src/web/account/onboarding/SignInStep.tsx', [
    ['<KiloMark className="size-4 text-current" />', ''],
    ['"500+ models"', '"Models"'], ['Frontier and open models from every major lab.', 'Availability depends on the provider.'],
    ['Credits & Kilo Pass', 'Billing'], ['One balance across every provider.', 'Check usage with your provider.'],
    ['Organization settings and billing, shared.', 'Your organization manages access.'],
    ['Search 500+ models', 'Search models'], ['500+ models from every major lab', 'Example models'],
  ]],
  ['shell/src/web/account/settings/KiloSignInCard.tsx', [
    ['<KiloMark />', ''], ['500+ models', 'Models'], ['Credits & Kilo Pass', 'Billing'],
    ['Connect your Kilo account', 'Kilo account'],
    ['One connection for frontier models, your credit balance, and team workspaces — without leaving the app.',
      'Sign in here only if you use Kilo Gateway.'],
  ]],
  ['shell/src/web/account/settings/KiloGatewayProviderCard.tsx', [
    ['One gateway to every model and provider', 'Requires a Kilo account'],
  ]],
  ['shell/src/web/account/settings/KiloGatewayAccountPanel.tsx', [
    ['Monthly credits at a flat rate for heavy usage.', 'Optional monthly subscription.'],
    ['Get Kilo Pass\n', 'View Kilo Pass\n'],
  ]],
  ['shell/src/web/feedback/SurveyCard.tsx', [
    ['Got 7 minutes?', 'Optional survey'],
    ["Tell us how Kilo Desktop is working for you. Finish the survey and you're entered to win a\n\t\t\t\t$100 gift card.",
      'Share feedback with the Kilo Desktop team.'],
    ["Let's go", 'Open survey'],
  ]],
]);

export function evaluationBrand(webRoot) {
  const plugins = resolve(webRoot, '../../plugins');
  const missing = new Set(pages.keys());
  return {
    name: 'flatcoworker-evaluation-brand',
    enforce: 'pre',
    apply: 'build',
    transform(source, id) {
      if (!id.endsWith('.tsx')) return;
      const file = relative(plugins, id).split(sep).join('/');
      const edits = pages.get(file);
      if (!edits) return;
      let code = source.replaceAll('\r\n', '\n');
      for (const [from, to] of edits) {
        if (code.split(from).length !== 2) throw new Error(`Unexpected branding anchor in ${file}: ${from}`);
        code = code.replace(from, to);
      }
      missing.delete(file);
      return { code, map: null };
    },
    buildEnd(error) {
      if (!error && missing.size) throw new Error(`Missing evaluation pages: ${[...missing].join(', ')}`);
    },
  };
}
