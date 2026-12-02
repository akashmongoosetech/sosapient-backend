require('dotenv').config();
const mongoose = require('mongoose');
const Blog = require('F:/projects22/Sosapient-all/Sosapient/sosapient-backend-main/models/blog.model');
(async()=>{
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    const blogs = await Blog.find({}, 'title slug status featured publishedAt createdAt').lean();
    console.log('Total blogs:', blogs.length);
    blogs.forEach(b => console.log(String(b.status).padEnd(11), String(b.featured), b.slug, '|', b.title));
  } catch(e) { console.error('ERR', e.message); }
  process.exit(0);
})();
