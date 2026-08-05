const baseUrl = (
  process.env.OPENAPI_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000'
).replace(/\/$/, '');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function operation(document, method, path) {
  const value = document.paths?.[path]?.[method.toLowerCase()];
  assert(value, `${method.toUpperCase()} ${path} is missing from OpenAPI.`);
  return value;
}

function resolvedSecurity(document, value) {
  return value.security ?? document.security ?? [];
}

function isBearerRequirement(value) {
  return (
    Array.isArray(value) &&
    value.some((requirement) => Array.isArray(requirement?.bearer))
  );
}

async function main() {
  const response = await fetch(`${baseUrl}/docs-json`);
  assert(response.ok, `OpenAPI endpoint returned HTTP ${response.status}.`);
  const document = await response.json();
  const methods = new Set([
    'get',
    'post',
    'put',
    'patch',
    'delete',
    'options',
    'head',
  ]);
  const operations = Object.values(document.paths ?? {}).flatMap((path) =>
    Object.entries(path ?? {})
      .filter(([method]) => methods.has(method))
      .map(([, value]) => value),
  );
  const schemas = Object.keys(document.components?.schemas ?? {});

  assert(document.openapi === '3.0.0', 'Unexpected OpenAPI version.');
  assert(operations.length === 264, 'OpenAPI operation count drifted.');
  assert(schemas.length === 129, 'OpenAPI schema count drifted.');
  assert(
    operations.every((value) => value.operationId && value.tags?.length),
    'Every operation must have operationId and at least one tag.',
  );
  assert(
    operations.every((value) => value['x-auth-mode'] === undefined),
    'Internal auth-mode extension leaked into the public contract.',
  );
  assert(
    document.components?.securitySchemes?.bearer,
    'Bearer security scheme is missing.',
  );

  const appointmentOperations = [
    operation(
      document,
      'get',
      '/api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/providers',
    ),
    operation(
      document,
      'post',
      '/api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/availability',
    ),
    operation(
      document,
      'patch',
      '/api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/availability/{availabilityId}',
    ),
    operation(
      document,
      'post',
      '/api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/appointments',
    ),
    operation(
      document,
      'get',
      '/api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/appointments',
    ),
    operation(
      document,
      'patch',
      '/api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/appointments/{appointmentId}/status',
    ),
  ];
  assert(
    appointmentOperations.every((value) =>
      isBearerRequirement(resolvedSecurity(document, value)),
    ),
    'Appointment runtime endpoints must require bearer authentication.',
  );

  const register = operation(document, 'post', '/api/{lang}/auth/register');
  assert(register.security?.length === 0, 'Register must be public.');
  const checkoutProviders = operation(
    document,
    'get',
    '/api/{lang}/billing/providers',
  );
  assert(
    checkoutProviders.security?.length === 0,
    'Checkout-provider catalog must be public.',
  );
  const platformProviders = operation(
    document,
    'get',
    '/api/{lang}/platform/billing/providers',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, platformProviders)),
    'Platform payment-provider configuration must require bearer auth.',
  );
  const customDomainClaim = operation(
    document,
    'post',
    '/api/{lang}/applications/{applicationId}/domains',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, customDomainClaim)),
    'Custom-domain claim must require bearer auth.',
  );
  const currentUser = operation(document, 'get', '/api/{lang}/auth/me');
  assert(
    isBearerRequirement(resolvedSecurity(document, currentUser)),
    'Current-user endpoint must require bearer auth.',
  );
  const signedFile = operation(
    document,
    'get',
    '/api/{lang}/applications/{applicationId}/assets/content',
  );
  assert(
    signedFile.security?.length === 0,
    'Signed file content must be public.',
  );
  const hostedRuntime = operation(
    document,
    'get',
    '/api/{lang}/runtime/bootstrap',
  );
  const hostedSecurity = resolvedSecurity(document, hostedRuntime);
  assert(
    hostedSecurity.some(
      (requirement) => Object.keys(requirement ?? {}).length === 0,
    ) && isBearerRequirement(hostedSecurity),
    'Hosted runtime must document optional bearer authentication.',
  );
  const hostedContext = operation(
    document,
    'get',
    '/api/{lang}/runtime/context',
  );
  const hostedContextSecurity = resolvedSecurity(document, hostedContext);
  assert(
    hostedContextSecurity.some(
      (requirement) => Object.keys(requirement ?? {}).length === 0,
    ) && isBearerRequirement(hostedContextSecurity),
    'Hosted runtime context must document optional bearer authentication.',
  );
  const landingBuilder = operation(
    document,
    'get',
    '/api/{lang}/applications/{applicationId}/landing',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, landingBuilder)),
    'Landing builder must require bearer authentication.',
  );
  const directLanding = operation(
    document,
    'get',
    '/api/{lang}/applications/{applicationId}/runtime/landing/bootstrap',
  );
  const directLandingSecurity = resolvedSecurity(document, directLanding);
  assert(
    directLandingSecurity.some(
      (requirement) => Object.keys(requirement ?? {}).length === 0,
    ) && isBearerRequirement(directLandingSecurity),
    'Direct landing runtime must document optional bearer authentication.',
  );
  const hostedLanding = operation(
    document,
    'get',
    '/api/{lang}/runtime/landing/bootstrap',
  );
  const hostedLandingSecurity = resolvedSecurity(document, hostedLanding);
  assert(
    hostedLandingSecurity.some(
      (requirement) => Object.keys(requirement ?? {}).length === 0,
    ) && isBearerRequirement(hostedLandingSecurity),
    'Hosted landing runtime must document optional bearer authentication.',
  );
  const landingPreview = operation(
    document,
    'get',
    '/api/{lang}/preview/{token}/landing/bootstrap',
  );
  assert(
    landingPreview.security?.length === 0,
    'Landing preview must be public and token-scoped.',
  );
  const panelAudienceRoles = operation(
    document,
    'put',
    '/api/{lang}/applications/{applicationId}/panels/{panelId}/audience-roles',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, panelAudienceRoles)),
    'Panel audience-role endpoint must require bearer auth.',
  );
  const schemaSqlExport = operation(
    document,
    'post',
    '/api/{lang}/applications/{applicationId}/schema/sql-export',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, schemaSqlExport)),
    'Schema SQL export must require bearer auth.',
  );
  assert(
    schemaSqlExport.requestBody?.content?.['application/json']?.schema?.$ref ===
      '#/components/schemas/SchemaSqlExportDto',
    'Schema SQL export request contract is missing.',
  );
  const recordPrincipals = operation(
    document,
    'get',
    '/api/{lang}/applications/{applicationId}/data/{modelKey}/principals',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, recordPrincipals)),
    'Record-principal endpoint must require bearer auth.',
  );
  const capabilityCatalog = operation(
    document,
    'get',
    '/api/{lang}/capabilities/catalog',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, capabilityCatalog)),
    'Capability catalog must require bearer auth.',
  );
  const platformDashboard = operation(
    document,
    'get',
    '/api/{lang}/platform/dashboard',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, platformDashboard)),
    'Platform dashboard must require bearer auth.',
  );
  const capabilityInstall = operation(
    document,
    'post',
    '/api/{lang}/applications/{applicationId}/capabilities',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, capabilityInstall)),
    'Capability installation must require bearer auth.',
  );
  assert(
    capabilityInstall.requestBody?.content?.['application/json']?.schema
      ?.$ref === '#/components/schemas/InstallApplicationCapabilityDto',
    'Capability installation request contract is missing.',
  );
  const capabilityManifest = operation(
    document,
    'get',
    '/api/{lang}/applications/{applicationId}/runtime/capabilities/manifest',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, capabilityManifest)),
    'Capability runtime manifest must require bearer auth.',
  );
  const capabilitySearch = operation(
    document,
    'post',
    '/api/{lang}/applications/{applicationId}/runtime/capabilities/search.application-search/search',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, capabilitySearch)),
    'Application search runtime must require bearer auth.',
  );
  assert(
    capabilitySearch.requestBody?.content?.['application/json']?.schema
      ?.$ref === '#/components/schemas/SearchCapabilityRecordsDto',
    'Application search request contract is missing.',
  );
  const landingSubmission = operation(
    document,
    'post',
    '/api/{lang}/applications/{applicationId}/runtime/landing/pages/{pageSlug}/submissions',
  );
  assert(
    landingSubmission.requestBody?.content?.['application/json']?.schema
      ?.$ref === '#/components/schemas/CreateLandingSubmissionDto',
    'Landing submission request contract is missing.',
  );
  const landingInbox = operation(
    document,
    'get',
    '/api/{lang}/applications/{applicationId}/landing/submissions',
  );
  assert(
    isBearerRequirement(resolvedSecurity(document, landingInbox)),
    'Landing submission inbox must require bearer auth.',
  );

  console.log(
    `OpenAPI contract audit passed: ${operations.length} operations, ${schemas.length} schemas.`,
  );
}

try {
  await main();
} catch (error) {
  console.error(`OpenAPI contract audit failed: ${error.stack ?? error}`);
  process.exitCode = 1;
}
