require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/user.model');
(async()=>{
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    const users = await User.find({}, 'email role name').lean();
    console.log('Users:', users.length);
    users.forEach(u => console.log(u.role.padEnd(10), u.email, '|', u.name));
  } catch(e) { console.error('ERR', e.message); }
  process.exit(0);
})();
