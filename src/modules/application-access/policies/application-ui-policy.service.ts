import { Injectable } from '@nestjs/common';
import { ApplicationAccessMode, Prisma } from '@prisma/client';
import type { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';

export type UiAccessPolicyIssue = {
  code: string;
  path: string;
  message: string;
};

type RuntimeScope = Awaited<
  ReturnType<ApplicationRuntimePolicyService['resolve']>
>;

type ParsedPolicy = {
  permissionCodes: string[];
  match: 'ALL' | 'ANY';
  ownerOnly: boolean;
};

@Injectable()
export class ApplicationUiPolicyService {
  requiresPermissions(value: unknown): boolean {
    const policy = this.parse(value);
    return Boolean(policy?.permissionCodes.length);
  }

  allows(scope: RuntimeScope, value: unknown): boolean {
    if (scope.isOwner) return true;
    const policy = this.parse(value);
    if (!policy) return false;
    if (policy.ownerOnly) return false;
    if (!policy.permissionCodes.length) return true;
    if (scope.application.accessMode !== ApplicationAccessMode.RBAC)
      return false;
    const assigned = new Set(scope.permissionCodes);
    return policy.match === 'ANY'
      ? policy.permissionCodes.some((code) => assigned.has(code))
      : policy.permissionCodes.every((code) => assigned.has(code));
  }

  validate(
    value: unknown,
    path: string,
    accessMode: ApplicationAccessMode,
    activePermissionCodes: ReadonlySet<string>,
  ): UiAccessPolicyIssue[] {
    if (value === null || value === undefined) return [];
    const policy = this.parse(value);
    if (!policy)
      return [
        {
          code: 'ACCESS_POLICY_INVALID',
          path,
          message:
            'Access policy must contain only ownerOnly, permissionCodes and match (ALL or ANY).',
        },
      ];
    if (!policy.permissionCodes.length) return [];
    if (accessMode !== ApplicationAccessMode.RBAC)
      return [
        {
          code: 'ACCESS_POLICY_REQUIRES_RBAC',
          path,
          message: 'Permission-based UI access policies require RBAC mode.',
        },
      ];
    const missing = policy.permissionCodes.filter(
      (code) => !activePermissionCodes.has(code),
    );
    return missing.length
      ? [
          {
            code: 'ACCESS_POLICY_PERMISSION_MISSING',
            path,
            message: `Access policy references inactive or missing permissions: ${missing.join(', ')}.`,
          },
        ]
      : [];
  }

  filterActionConfig(
    value: Prisma.JsonValue,
    scope: RuntimeScope,
  ): Prisma.JsonValue {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return value;
    const config = { ...value } as Record<string, Prisma.JsonValue>;
    for (const key of ['actions', 'rowActions']) {
      const actions = config[key];
      if (Array.isArray(actions))
        config[key] = actions.filter((action) =>
          this.allows(scope, this.policyOf(action)),
        );
    }
    for (const key of ['action', 'successAction']) {
      const action = config[key];
      if (action !== undefined && !this.allows(scope, this.policyOf(action)))
        delete config[key];
    }
    return config;
  }

  actionPolicies(value: unknown): { path: string; policy: unknown }[] {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const config = value as Record<string, unknown>;
    const result: { path: string; policy: unknown }[] = [];
    for (const key of ['actions', 'rowActions']) {
      const actions = config[key];
      if (!Array.isArray(actions)) continue;
      actions.forEach((action, index) => {
        const policy = this.policyOf(action);
        if (policy !== undefined)
          result.push({ path: `${key}.${index}.accessPolicy`, policy });
      });
    }
    for (const key of ['action', 'successAction']) {
      const policy = this.policyOf(config[key]);
      if (policy !== undefined)
        result.push({ path: `${key}.accessPolicy`, policy });
    }
    return result;
  }

  private policyOf(value: unknown): unknown {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>).accessPolicy
      : undefined;
  }

  private parse(value: unknown): ParsedPolicy | undefined {
    if (value === null || value === undefined)
      return { permissionCodes: [], match: 'ALL', ownerOnly: false };
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return undefined;
    const source = value as Record<string, unknown>;
    if (
      Object.keys(source).some(
        (key) => !['ownerOnly', 'permissionCodes', 'match'].includes(key),
      )
    )
      return undefined;
    const codes = source.permissionCodes ?? [];
    const match = source.match ?? 'ALL';
    const ownerOnly = source.ownerOnly ?? false;
    if (
      !Array.isArray(codes) ||
      codes.length > 50 ||
      !codes.every(
        (code) =>
          typeof code === 'string' &&
          code.length > 0 &&
          code.length <= 160 &&
          /^[A-Za-z][A-Za-z0-9_.:-]*$/.test(code),
      ) ||
      new Set(codes).size !== codes.length ||
      typeof ownerOnly !== 'boolean' ||
      (match !== 'ALL' && match !== 'ANY')
    )
      return undefined;
    return { permissionCodes: codes as string[], match, ownerOnly };
  }
}
