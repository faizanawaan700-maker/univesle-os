import { database } from "@ubos/database";

export const setupIntegrationDatabase = async () => {
  // Ensure database connection is active
  await database.$connect();
};

export const closeIntegrationDatabase = async () => {
  // Disconnect database pool
  await database.$disconnect();
};