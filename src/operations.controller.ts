import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
} from '@nestjs/common';
import { MoveInput, Operation, OPERATIONS_SERVICE, OperationsService } from './operation';

@Controller('operations')
export class OperationsController {
  constructor(@Inject(OPERATIONS_SERVICE) private readonly operations: OperationsService) {}

  @Patch(':id')
  move(@Param('id', ParseIntPipe) id: number, @Body() body: unknown): Promise<Operation> {
    return this.operations.move(id, parseMoveInput(body));
  }
}

function parseMoveInput(body: unknown): MoveInput {
  const { lineId, start, end, expectedVersion } = (body ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(lineId) || !Number.isInteger(expectedVersion)) {
    throw new BadRequestException('lineId and expectedVersion must be integers');
  }
  if (typeof start !== 'string' || typeof end !== 'string' || !(Date.parse(start) < Date.parse(end))) {
    throw new BadRequestException('start and end must be timestamps with start before end');
  }
  return { lineId: lineId as number, start, end, expectedVersion: expectedVersion as number };
}
