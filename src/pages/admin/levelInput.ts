/** What Event settings sends for one level (api.adminSaveLevel), built from the current settings plus a change. */
import { bookingOpenFor, type Level, type LevelInput, type Settings } from '../../lib/types';
import { levelDays } from '../../lib/time';

export function levelInputOf(s: Settings, level: Level, change: Partial<LevelInput> = {}): LevelInput {
  return {
    bookingOpen: bookingOpenFor(s, level),
    days: levelDays(s, level).map(({ level: _level, ...d }) => d),
    slcStart: s.slcStart,
    slcMinutes: s.slcMinutes,
    ...change,
  };
}
