import { runService } from '@haulboard/carrier-kit';
import { startTidewater } from './tidewater';

const { TIDEWATER_USER: user, TIDEWATER_PASSWORD: password } = process.env;

runService(4702, (options) => startTidewater({ ...options, user, password }));
