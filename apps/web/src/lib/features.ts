import { AUTH_CONFIG } from "./auth/config";
import { legalPublished } from "./legal";
import { resolveFeatures } from "./stages";

/**
 * Estágios efetivos deste build (ver src/lib/stages.ts).
 *
 *   VITE_STAGE_GOOGLE_AUTH   off | testing | production   (padrão: testing, se configurado)
 *   VITE_STAGE_EMAIL_AUTH    off | testing | production   (padrão: off)
 *   VITE_STAGE_EMAIL_SIGNUP  off | testing | production   (padrão: off)
 *   VITE_STAGE_PROFILE_PERSISTENCE off | testing | production (padrão: off; exige login real)
 *
 *   VITE_STAGE_PAYMENTS      off | sandbox | production   (padrão: off; exige a agenda real)
 *
 * Demonstração (dados fictícios): SÓ com VITE_DEMO_MODE=on (desenvolvimento e CI). Em produção as
 * rotas /aluno, /professor e /perfil-de-acesso redirecionam para os fluxos reais.
 */
export const FEATURES = resolveFeatures(import.meta.env, {
  supabaseReady: AUTH_CONFIG.supabaseReady,
  googleReady: AUTH_CONFIG.googleReady,
  legalPublished,
});

/** Demonstração com dados fictícios: desligada por padrão (produção). */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "on";
