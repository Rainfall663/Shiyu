import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AdminController } from './admin.controller.js';
import { HealthController } from './health.controller.js';
import { ApiContextService } from './context.service.js';
import { ChildrenController } from './children.controller.js';
import { RequirementsController } from './requirements.controller.js';
import { RequirementHallController } from './requirement-hall.controller.js';
import { MatchesController } from './matches.controller.js';
import { TeachersController } from './teachers.controller.js';
import { ApplicationsController } from './applications.controller.js';
import { AdminApplicationsController } from './admin-applications.controller.js';
import { AdminMatchesController } from './admin-matches.controller.js';
import { AssignmentController } from './assignment.controller.js';
import { EscrowController } from './escrow.controller.js';
import { TrialSessionController } from './trial-session.controller.js';

@Module({ controllers: [HealthController, AuthController, AdminController, ChildrenController, RequirementsController, RequirementHallController, MatchesController, TeachersController, ApplicationsController, AdminApplicationsController, AdminMatchesController, AssignmentController, EscrowController, TrialSessionController], providers: [ApiContextService] })
export class AppModule {}
