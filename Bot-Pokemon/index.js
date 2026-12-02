
require("dotenv").config();

const {
    Client,
    GatewayIntentBits,
    REST,
    Routes,
    SlashCommandBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle
} = require("discord.js");

const fs = require("fs");
const crypto = require("crypto");

// =====================================
// CONFIGURATION
// =====================================

const TOKEN = process.env.DISCORD_TOKEN;

const AUTHORIZED_USERS = [
    "591366265004621834",
    "361152277194473473"
];

const DRAW_CHANNEL_ID = "1548754380159975606";
const DRAW_DATE = new Date("2026-12-18T20:00:00+01:00");
const DATA_FILE = "./bot_pokemon.json";

if (!TOKEN) {
    throw new Error("DISCORD_TOKEN manquant dans .env");
}

const client = new Client({
    intents: [GatewayIntentBits.Guilds]
});

function isAuthorized(interaction) {
    return AUTHORIZED_USERS.includes(interaction.user.id);
}

// =====================================
// SAUVEGARDE
// =====================================

let data = {
    participants: [],
    drawn: false,
    winner: null,
    drawnAt: null
};

if (fs.existsSync(DATA_FILE)) {
    try {
        data = {
            ...data,
            ...JSON.parse(fs.readFileSync(DATA_FILE, "utf8"))
        };
    } catch (error) {
        console.error("Erreur de lecture :", error);
        throw new Error("Sauvegarde illisible : arrêt pour protéger les données.");
    }
}

function saveData() {
    const tempFile = DATA_FILE + ".tmp";
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2));
    fs.renameSync(tempFile, DATA_FILE);
}

function findParticipant(name) {
    return data.participants.find(
        p => p.name.toLowerCase() === name.toLowerCase()
    );
}

// =====================================
// GESTION DES TICKETS
// =====================================

function modifyTickets(name, amount) {
    const participant = findParticipant(name);

    if (!participant) return "not_found";
    if (data.drawn) return "drawn";

    if (amount > 0) {
        const today = new Date().toLocaleDateString("fr-CA", {
            timeZone: "Europe/Paris"
        });

        if (participant.attendance[today] !== undefined) {
            return "already_added";
        }

        participant.attendance[today] = amount;
        participant.tickets += amount;
    } else {
        const removal = Math.abs(amount);

        if (participant.tickets < removal) {
            return "insufficient";
        }

        participant.tickets -= removal;
    }

    saveData();
    return "success";
}

// =====================================
// MENU DES DRESSEURS
// =====================================

function createParticipantMenu() {
    const options = data.participants.slice(0, 25).map(p => ({
        label: p.name,
        value: p.name,
        description: `${p.tickets} ticket(s) bonus`
    }));

    const menu = new StringSelectMenuBuilder()
        .setCustomId("choisir_dresseur")
        .setPlaceholder("Choisir un dresseur")
        .addOptions(options);

    return new ActionRowBuilder().addComponents(menu);
}

// =====================================
// COMMANDES DISCORD
// =====================================

const commands = [
    new SlashCommandBuilder()
        .setName("ajouter")
        .setDescription("Ajouter un dresseur")
        .addStringOption(option =>
            option.setName("nom")
                .setDescription("Nom du dresseur")
                .setRequired(true)
                .setMaxLength(50)
        ),

    new SlashCommandBuilder()
        .setName("attribuer")
        .setDescription("Gérer les tickets d'un dresseur"),

    new SlashCommandBuilder()
        .setName("panneau")
        .setDescription("Ouvrir le panneau de gestion des tickets"),

    new SlashCommandBuilder()
        .setName("participants")
        .setDescription("Afficher la liste des participants"),

    new SlashCommandBuilder()
        .setName("statistiques")
        .setDescription("Afficher les statistiques du tirage"),

    new SlashCommandBuilder()
        .setName("tirage")
        .setDescription("Lancer le tirage au sort")
].map(command => command.toJSON());

// =====================================
// TIRAGE AU SORT
// =====================================

async function performDraw(channel) {
    if (data.drawn) {
        await channel.send("⚠️ Le tirage a déjà été effectué.");
        return;
    }

    const participants = data.participants.filter(p => p.tickets > 0);
    const total = participants.reduce((sum, p) => sum + p.tickets, 0);

    if (total === 0) {
        await channel.send("⚠️ Aucun ticket bonus attribué. Tirage impossible.");
        return;
    }

    const winningNumber = crypto.randomInt(total);
    let current = 0;
    let winner = null;

    for (const participant of participants) {
        current += participant.tickets;

        if (winningNumber < current) {
            winner = participant;
            break;
        }
    }

    const announcement = [
        "🎟️ **FIN DES INSCRIPTIONS !**",
        "",
        `👥 Participants : **${participants.length}**`,
        `🎫 Tickets bonus : **${total}**`,
        "",
        "**📋 LISTE DES PARTICIPANTS**",
        ...participants.map(p =>
            `• ${p.name} : **${p.tickets} ticket(s)**`
        ),
        "",
        `🎉 **LE GAGNANT EST : ${winner.name} !** 🎉`,
        "Félicitations ! 🎁"
    ];

    let message = "";

    for (const line of announcement) {
        if ((message + line + "\n").length > 1900) {
            await channel.send(message);
            message = "";
        }

        message += line + "\n";
    }

    if (message) {
        await channel.send(message);
    }

    data.drawn = true;
    data.winner = winner.name;
    data.drawnAt = new Date().toISOString();
    saveData();
}

// =====================================
// DEMARRAGE DU BOT
// =====================================

let drawInterval = null;
let drawInProgress = false;

client.once("ready", async () => {
    console.log(`Bot connecté : ${client.user.tag}`);

    const rest = new REST({ version: "10" }).setToken(TOKEN);

    try {
        await rest.put(
            Routes.applicationCommands(client.user.id),
            { body: commands }
        );

        console.log("Commandes enregistrées !");
    } catch (error) {
        console.error("Erreur commandes :", error);
    }

    async function checkAutomaticDraw() {
        if (data.drawn || drawInProgress || new Date() < DRAW_DATE) {
            return;
        }

        drawInProgress = true;

        try {
            const channel = await client.channels.fetch(DRAW_CHANNEL_ID);

            if (!channel || !channel.isTextBased()) {
                throw new Error("Salon de tirage introuvable ou inaccessible.");
            }

            await performDraw(channel);
        } catch (error) {
            console.error("Erreur tirage automatique :", error);
        } finally {
            drawInProgress = false;
        }
    }

    if (!drawInterval) {
        drawInterval = setInterval(checkAutomaticDraw, 30000);
    }

    await checkAutomaticDraw();
});

// =====================================
// INTERACTIONS
// =====================================

client.on("interactionCreate", async interaction => {
    try {

        // COMMANDES SLASH
        if (interaction.isChatInputCommand()) {
            const command = interaction.commandName;

            const protectedCommands = [
                "ajouter",
                "attribuer",
                "panneau",
                "tirage"
            ];

            if (
                protectedCommands.includes(command) &&
                !isAuthorized(interaction)
            ) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé à utiliser cette commande.",
                    ephemeral: true
                });
            }

            if (
                data.drawn &&
                ["ajouter", "attribuer", "panneau"].includes(command)
            ) {
                return interaction.reply({
                    content: "Les inscriptions sont fermées.",
                    ephemeral: true
                });
            }

            // AJOUTER UN DRESSEUR
            if (command === "ajouter") {
                const name = interaction.options.getString("nom").trim();

                if (findParticipant(name)) {
                    return interaction.reply({
                        content: `⚠️ **${name}** est déjà inscrit.`,
                        ephemeral: true
                    });
                }

                data.participants.push({
                    name,
                    tickets: 0,
                    attendance: {}
                });

                saveData();

                return interaction.reply(
                    `✅ **${name}** a été ajouté aux participants !`
                );
            }

            // ATTRIBUER OU RETIRER DES TICKETS
            if (command === "attribuer" || command === "panneau") {
                if (data.participants.length === 0) {
                    return interaction.reply({
                        content: "Aucun dresseur enregistré. Utilise /ajouter.",
                        ephemeral: true
                    });
                }

                return interaction.reply({
                    content:
                        "🎟️ **GESTION DES TICKETS BONUS**\n\n" +
                        "Choisis le dresseur à modifier :",
                    components: [createParticipantMenu()],
                    ephemeral: true
                });
            }

            // PARTICIPANTS

if (command === "participants") {
    const participants = [...data.participants].sort((a, b) =>
        a.name.localeCompare(b.name, "fr")
    );

    const total = participants.reduce(
        (sum, p) => sum + Number(p.tickets || 0),
        0
    );

    const introduction =
        "🎅🎄 **GRAND TIRAGE AU SORT DE NOËL** 🎄🎅\n\n" +
        "Bienvenue au grand tirage au sort de la communauté Pokémon GO de Haguenau ! 🍀\n\n" +
        "━━━━━━━━━━━━━━━━━━━━\n" +
        "🍀 **COMMENT AUGMENTER TES CHANCES ?**\n\n" +
        "Chaque ticket représente une chance de gagner !\n" +
        "• 1 ticket = 1 chance\n" +
        "• 3 tickets = 3 chances\n\n" +
        "Plus tu possèdes de tickets, plus tu as de chances de gagner !\n\n" +
        "━━━━━━━━━━━━━━━━━━━━\n" +
        "🎲 **COMMENT FONCTIONNE LE TIRAGE ?**\n\n" +
        "Un numéro aléatoire est attribué à chaque ticket. " +
        "Le bot tire ensuite un numéro au hasard pour désigner le gagnant.\n\n" +
        "━━━━━━━━━━━━━━━━━━━━\n" +
        "📅 **DATE DU TIRAGE**\n\n" +
        "Vendredi 18 décembre 2026 à 20h00.\n" +
        "Le gagnant sera annoncé automatiquement !\n\n" +
        "━━━━━━━━━━━━━━━━━━━━\n" +
        "📍 **COMMENT PARTICIPER ?**\n\n" +
        "Retrouve toutes les informations ici :\n" +
        "https://discord.com/channels/1483588116219429026/1548754380159975606\n\n" +
        "━━━━━━━━━━━━━━━━━━━━\n" +
        "🎫 **LISTE DES PARTICIPANTS**\n\n";

    const lignes = participants.length > 0
        ? participants.map(p =>
            `• **${p.name}** : ${p.tickets} ticket(s)`
        )
        : ["Aucun participant pour le moment."];

    const messages = [];
    let messageActuel = introduction;

    for (const ligne of lignes) {
        const ajout = ligne + "\n";

        if ((messageActuel + ajout).length > 1800) {
            messages.push(messageActuel);
            messageActuel = "";
        }

        messageActuel += ajout;
    }

    const piedDePage =
        `\n━━━━━━━━━━━━━━━━━━━━\n` +
        `🎟️ **TOTAL : ${total} tickets distribués**`;

    if ((messageActuel + piedDePage).length > 2000) {
        messages.push(messageActuel);
        messageActuel = piedDePage;
    } else {
        messageActuel += piedDePage;
    }

    messages.push(messageActuel);

    await interaction.reply({
        content: "📢 La liste des participants est publiée !",
    });

    for (const contenu of messages) {
        await interaction.channel.send({
            content: contenu
        });
    }

    return;
}

            // STATISTIQUES
            if (command === "statistiques") {
                const total = data.participants.reduce(
                    (sum, p) => sum + p.tickets, 0
                );

                return interaction.reply(
                    `👥 Participants : **${data.participants.length}**\n` +
                    `🎫 Tickets bonus : **${total}**\n` +
                    `📅 Tirage : **18 décembre 2026 à 20h00**`
                );
            }

            // TIRAGE MANUEL
            if (command === "tirage") {
                await interaction.deferReply({ ephemeral: true });

                const channel = await client.channels.fetch(DRAW_CHANNEL_ID);

                await performDraw(channel);

                return interaction.editReply(
                    "Le tirage a été traité dans le salon prévu."
                );
            }
        }

        // MENU DEROULANT DES DRESSEURS
        if (
            interaction.isStringSelectMenu() &&
            interaction.customId === "choisir_dresseur"
        ) {
            if (!isAuthorized(interaction)) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé.",
                    ephemeral: true
                });
            }

            const name = interaction.values[0];

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`ticket:1:${Buffer.from(name).toString("base64url")}`)
                    .setLabel("+1 ticket")
                    .setStyle(ButtonStyle.Success),

                new ButtonBuilder()
                    .setCustomId(`ticket:3:${Buffer.from(name).toString("base64url")}`)
                    .setLabel("+3 tickets")
                    .setStyle(ButtonStyle.Success),

                new ButtonBuilder()
                    .setCustomId(`ticket:-1:${Buffer.from(name).toString("base64url")}`)
                    .setLabel("−1 ticket")
                    .setStyle(ButtonStyle.Danger),

                new ButtonBuilder()
                    .setCustomId(`ticket:-3:${Buffer.from(name).toString("base64url")}`)
                    .setLabel("−3 tickets")
                    .setStyle(ButtonStyle.Danger)
            );

            return interaction.reply({
                content:
                    `👤 Dresseur sélectionné : **${name}**\n\n` +
                    "Choisis l'opération à effectuer :",
                components: [row],
                ephemeral: true
            });
        }

        // BOUTONS AJOUT / RETRAIT
        if (
            interaction.isButton() &&
            interaction.customId.startsWith("ticket:")
        ) {
            if (!isAuthorized(interaction)) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé.",
                    ephemeral: true
                });
            }

            const [, amountText, encodedName] =
                interaction.customId.split(":");

            const amount = Number(amountText);
            const name = Buffer.from(
                encodedName,
                "base64url"
            ).toString();

            const result = modifyTickets(name, amount);

            const messages = {
                not_found: "❌ Dresseur introuvable.",
                drawn: "Le tirage est terminé.",
                already_added:
                    "⚠️ Des tickets ont déjà été attribués à ce dresseur aujourd'hui.",
                insufficient:
                    "❌ Ce dresseur ne possède pas assez de tickets pour ce retrait.",
                success:
                    amount > 0
                        ? `✅ **${name}** reçoit **${amount} ticket(s) bonus** !`
                        : `✅ **${name}** perd **${Math.abs(amount)} ticket(s) bonus** !`
            };

            const participant = findParticipant(name);
            const remaining = participant
                ? `\n🎫 Nouveau total : **${participant.tickets} ticket(s)**`
                : "";

            return interaction.update({
                content: messages[result] + (result === "success" ? remaining : ""),
                components: []
            });
        }

    } catch (error) {
        console.error("Erreur interaction :", error);

        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({
                content: "Une erreur est survenue. Consulte les journaux du bot.",
                ephemeral: true
            }).catch(() => {});
        }
    }
});

client.login(TOKEN);
