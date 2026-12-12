
require("dotenv").config();

const db = require("./db");
const bcrypt = require("bcryptjs");
const readline = require("readline");

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const admins = db.prepare(
    "SELECT id, email FROM users WHERE role = 'admin'"
).all();

if (admins.length === 0) {
    console.log("No admin account found.");
    rl.close();
    db.close();
    process.exit(1);
}

console.log("\nExisting admin accounts:");
admins.forEach(admin => console.log(admin.email));

rl.question("\nEnter the admin email to reset: ", email => {
    const admin = admins.find(
        a => a.email.toLowerCase() === email.trim().toLowerCase()
    );

    if (!admin) {
        console.log("Admin email not found.");
        rl.close();
        db.close();
        return;
    }

    rl.question("Enter your new password: ", password => {
        if (password.length < 8) {
            console.log("Password must be at least 8 characters.");
            rl.close();
            db.close();
            return;
        }

        const hash = bcrypt.hashSync(password, 10);

        db.prepare(`
            UPDATE users
            SET password_hash = ?, active = 1
            WHERE id = ? AND role = 'admin'
        `).run(hash, admin.id);

        console.log("\nAdmin password reset successfully!");
        console.log("Email:", admin.email);

        rl.close();
        db.close();
    });
});
