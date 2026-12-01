import { Router } from 'express';
import { requireDb } from '../middleware/requireDb';
import { requireIntegrationKey } from '../middleware/integrationKey';
import { validateBody } from '../middleware/validate';
import {
  syncCrmApartmentRecords,
  syncCrmFinanceRecords,
  syncCrmProperties,
} from '../controllers/integrations.controller';
import {
  syncCrmApartmentRecordsSchema,
  syncCrmFinanceRecordsSchema,
  syncCrmPropertiesSchema,
} from '../validators/integration.validators';

const router = Router();

// Server-to-server: no `authenticate`/`requireRole` (the caller is the CRM backend, not a user).
// The shared CRM_INTEGRATION_KEY is the only gate, so keep this router free of user-facing routes.
router.use(requireIntegrationKey, requireDb);

router.post('/crm/properties', validateBody(syncCrmPropertiesSchema), syncCrmProperties);
router.post('/crm/apartment-records', validateBody(syncCrmApartmentRecordsSchema), syncCrmApartmentRecords);
router.post('/crm/finance-records', validateBody(syncCrmFinanceRecordsSchema), syncCrmFinanceRecords);

export default router;
