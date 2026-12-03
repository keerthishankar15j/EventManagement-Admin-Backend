require("dotenv").config();

const app = require("./App");
const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log(`Admin API server running on port ${port}`);
});
