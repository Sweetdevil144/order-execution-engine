import dotenv from 'dotenv';

dotenv.config();

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'test';
}

if (!process.env.EXECUTION_MODE) {
  process.env.EXECUTION_MODE = 'mock';
}

