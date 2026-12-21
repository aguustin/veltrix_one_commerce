import { systemClock, type Clock } from '@commerce/shared';

export const CLOCK = Symbol('CLOCK');
export const clockProvider = { provide: CLOCK, useValue: systemClock satisfies Clock };
