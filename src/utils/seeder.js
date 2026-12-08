const { SANGAM_LABORATORY } = require('../constants/laboratory');
const Laboratory = require('../models/Laboratory');
const User = require('../models/User');
const { ROLES } = require('../constants/roles');

const seedInitialData = async ({
  adminEmail = process.env.SEED_ADMIN_EMAIL,
  adminPassword = process.env.SEED_ADMIN_PASSWORD,
  pathologistEmail = process.env.SEED_PATHOLOGIST_EMAIL,
  pathologistPassword = process.env.SEED_PATHOLOGIST_PASSWORD,
} = {}) => {
  const existingLab = await Laboratory.findOne({ code: SANGAM_LABORATORY.code });
  const accounts = [
    { username: 'admin', name: 'Sangam Administrator', role: ROLES.ADMINISTRATOR, email: adminEmail, password: adminPassword },
  ];
  if (pathologistEmail || pathologistPassword) {
    accounts.push({ username: 'pathologist', name: 'Sangam Pathologist', role: ROLES.PATHOLOGIST, email: pathologistEmail, password: pathologistPassword });
  }

  const pending = [];
  for (const account of accounts) {
    if (existingLab && await User.exists({ laboratoryId: existingLab._id, username: account.username })) {
      continue;
    }
    const prefix = `SEED_${account.username.toUpperCase()}`;
    account.email = account.email?.trim().toLowerCase();
    if (!account.email || !account.password || account.password.length < 6) {
      throw new Error(`Set ${prefix}_EMAIL and ${prefix}_PASSWORD (at least 6 characters) to create the Sangam ${account.username} account.`);
    }
    if (pending.some((item) => item.email === account.email) || await User.exists({ email: account.email })) {
      throw new Error(`The email in ${prefix}_EMAIL is already in use. Choose a unique email or repair the existing account's laboratory reference.`);
    }
    pending.push(account);
  }

  const lab = existingLab || await Laboratory.create(SANGAM_LABORATORY);
  for (const account of pending) {
    await User.create({ ...account, laboratoryId: lab._id });
  }
  return lab;
};

module.exports = { seedInitialData };
