export class ServiceError extends Error {
  constructor(code, message, suggestion = '', status = 400, details = undefined) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.suggestion = suggestion;
    this.status = status;
    this.details = details;
  }

  toJSON() {
    const body = {
      code: this.code,
      message: this.message,
      suggestion: this.suggestion,
    };
    if (this.details !== undefined) {
      Object.assign(body, this.details);
    }
    return body;
  }
}
