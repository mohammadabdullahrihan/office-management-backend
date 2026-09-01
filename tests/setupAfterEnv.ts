import mongoose from 'mongoose';
import { connectDB } from '../src/config/db';

// A Jest `setupFilesAfterEnv` entry — runs once per test file too, but
// *after* the test framework (describe/it/beforeAll/...) is installed, so it
// can register hooks that apply to every test in every file automatically.
// Connects the shared in-memory MongoDB once per test file and wipes every
// collection after each test, so tests never leak state into one another
// (a duplicate-email conflict in test #2 because test #1 created that user,
// an "already checked in today" conflict from a previous test's Attendance
// row, etc.) without every test file having to remember to do it itself.

beforeAll(async () => {
  await connectDB();
});

afterEach(async () => {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return;
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
});

afterAll(async () => {
  await mongoose.connection.close();
});
