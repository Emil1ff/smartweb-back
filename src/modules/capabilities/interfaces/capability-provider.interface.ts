import type { Prisma } from '@prisma/client';

export const CAPABILITY_AVAILABILITIES = [
  'CORE',
  'AVAILABLE',
  'BETA',
  'PLANNED',
  'RETIRED',
] as const;

export type CapabilityAvailability = (typeof CAPABILITY_AVAILABILITIES)[number];

export const CAPABILITY_CATEGORIES = [
  'IDENTITY',
  'DATA',
  'CONTENT',
  'SECURITY',
  'COMMUNICATION',
  'SCHEDULING',
  'AUTOMATION',
  'COMMERCE',
  'ANALYTICS',
  'SEARCH',
  'LOCATION',
  'DOCUMENTS',
  'INTEGRATION',
] as const;

export type CapabilityCategory = (typeof CAPABILITY_CATEGORIES)[number];

export const CAPABILITY_BINDING_REQUIREMENTS = [
  'NONE',
  'OPTIONAL',
  'REQUIRED',
] as const;

export type CapabilityBindingRequirement =
  (typeof CAPABILITY_BINDING_REQUIREMENTS)[number];

export interface CapabilityLocalizedText {
  az: string;
  en: string;
  ru: string;
}

export interface CapabilityDefinition {
  key: string;
  currentVersion: number;
  category: CapabilityCategory;
  name: CapabilityLocalizedText;
  description: CapabilityLocalizedText;
  features: CapabilityLocalizedText[];
  requirements: CapabilityLocalizedText[];
  availability: CapabilityAvailability;
  installable: boolean;
  providerRegistered: boolean;
  /** False when Root disabled the catalog key via PlatformCapabilityPolicy. */
  platformEnabled: boolean;
  requiresRbac: boolean;
  panelBinding: CapabilityBindingRequirement;
  roleBinding: CapabilityBindingRequirement;
  configKeys: string[];
  secretKeysForbidden: true;
}

export interface PresentedCapabilityDefinition extends Omit<
  CapabilityDefinition,
  'name' | 'description' | 'features' | 'requirements'
> {
  name: string;
  description: string;
  features: string[];
  requirements: string[];
}

export interface CapabilityValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface CapabilityProviderContext {
  applicationId: string;
  installationId: string;
  actorId: string;
  panelId?: string;
  config: Record<string, unknown>;
}

export interface CapabilityProviderEligibilityContext {
  applicationId: string;
  config: Record<string, unknown>;
  panelIds: string[];
  roleBindings: Array<{ roleId: string; scope: string }>;
}

export interface CapabilityProvider {
  readonly key: string;
  readonly version: number;

  validateConfig?(config: Record<string, unknown>): CapabilityValidationIssue[];

  validateEligibility?(
    context: CapabilityProviderEligibilityContext,
    db: Pick<Prisma.TransactionClient, 'dataModel'>,
  ): Promise<CapabilityValidationIssue[]> | CapabilityValidationIssue[];

  manifest?(
    context: CapabilityProviderContext,
  ): Promise<Record<string, unknown>> | Record<string, unknown>;

  bootstrap?(
    context: CapabilityProviderContext,
  ): Promise<Record<string, unknown>> | Record<string, unknown>;
}
