import React from "react";
import { ONBOARDING_SKILLS, ONBOARDING_INTERESTS } from "../../backend/contracts/onboardingTaxonomy";
import FrontendSVG from "@/assets/images/onboarding/frontend.svg";
import BackendSVG from "@/assets/images/onboarding/backend.svg";
import AiMlSVG from "@/assets/images/onboarding/ai_ml.svg";
import DevopsSVG from "@/assets/images/onboarding/devops.svg";
import DatabaseSVG from "@/assets/images/onboarding/database.svg";
import MobileSVG from "@/assets/images/onboarding/mobile.svg";
import SystemsSVG from "@/assets/images/onboarding/systems.svg";

export interface SkillCategory {
  id: string;
  title: string;
  icon: React.JSX.Element;
  order: number;
}

const SKILL_ICONS = [FrontendSVG, BackendSVG, AiMlSVG, DevopsSVG, DatabaseSVG, MobileSVG, SystemsSVG];
export const SKILL_CATEGORIES: SkillCategory[] = ONBOARDING_SKILLS.map((category, index) => {
  const Icon = SKILL_ICONS[index];
  return { ...category, order: index + 1, icon: <Icon width={24} height={24} /> };
});

export const INTEREST_CATEGORIES = ONBOARDING_INTERESTS;
