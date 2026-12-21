import { DynamicModule, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { Kysely } from 'kysely';
import { createDb, Database, KYSELY } from './db';
import { FixedOperationsService } from './fixed-operations.service';
import { NaiveOperationsService } from './naive-operations.service';
import { BEFORE_WRITE, OPERATIONS_SERVICE } from './operation';
import { OperationsController } from './operations.controller';

export type Implementation = 'naive' | 'fixed';

@Module({})
export class AppModule implements OnApplicationShutdown {
  constructor(@Inject(KYSELY) private readonly db: Kysely<Database>) {}

  static forRoot(implementation: Implementation, databaseUrl: string): DynamicModule {
    return {
      module: AppModule,
      controllers: [OperationsController],
      providers: [
        { provide: KYSELY, useFactory: () => createDb(databaseUrl) },
        { provide: BEFORE_WRITE, useValue: () => Promise.resolve() },
        {
          provide: OPERATIONS_SERVICE,
          useClass: implementation === 'naive' ? NaiveOperationsService : FixedOperationsService,
        },
      ],
    };
  }

  onApplicationShutdown(): Promise<void> {
    return this.db.destroy();
  }
}
