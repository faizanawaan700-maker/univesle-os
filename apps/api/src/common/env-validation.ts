// Production environment variable validation.
// This file is imported during application bootstrap to validate
// required configuration based on the current NODE_ENV.

// Development mode: relaxed - .env files are expected and loaded automatically.
// Production mode: strict - required variables must be set via process environment.

// No exports needed - this file only throws during bootstrap if validation fails.