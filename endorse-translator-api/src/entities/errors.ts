/**
 * Errores de dominio. Los servicios lanzan estos errores y el plugin de errores
 * los traduce a HTTP: así la lógica de negocio no depende de Hapi/Boom.
 */

export interface ValidationIssue {
  /** Campo del JSON plano (o etiqueta/ruta si es constante). */
  field: string;
  /** Destino en el JSON del core. */
  target: string;
  reason: 'REQUIRED' | 'INVALID_TYPE';
  message: string;
}

export abstract class DomainError extends Error {
  abstract readonly code: string;
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class TemplateNotFoundError extends DomainError {
  readonly code = 'TEMPLATE_NOT_FOUND';
  constructor(
    readonly productCode: string,
    readonly endorsementTypeCode: string,
  ) {
    super(
      `No existe una plantilla activa para producto "${productCode}" y tipo de endoso "${endorsementTypeCode}"`,
    );
  }
}

export class EndorsementValidationError extends DomainError {
  readonly code = 'ENDORSEMENT_VALIDATION_FAILED';
  constructor(readonly issues: ValidationIssue[]) {
    super(`El JSON de entrada no cumple la plantilla configurada (${issues.length} error(es))`);
  }
}

export class TemplateConfigurationError extends DomainError {
  readonly code = 'TEMPLATE_MISCONFIGURED';
  constructor(message: string) {
    super(message);
  }
}

/** Otra solicitud creó la misma versión de plantilla al mismo tiempo (índice único). */
export class TemplateVersionConflictError extends DomainError {
  readonly code = 'TEMPLATE_VERSION_CONFLICT';
  constructor(
    readonly productCode: string,
    readonly endorsementTypeCode: string,
  ) {
    super(
      `Otra solicitud creó una versión de la plantilla "${productCode}/${endorsementTypeCode}" al mismo tiempo. Reintente.`,
    );
  }
}

export class InvalidCredentialsError extends DomainError {
  readonly code = 'INVALID_CREDENTIALS';
  constructor() {
    super('Credenciales de cliente inválidas');
  }
}
