const discord = require('discord.js');
require('dotenv').config();

// --- CONFIGURATION & BRANDING ---
const ADMIN_ID = '1321975455842046080'; // .aera01 (Academy Administrator)
const BOT_NAME = 'Crestbourne Academy | VC Assistant';
const BOT_FOOTER = 'Crestbourne Academy | VC Management System';
const BRAND_EMOJI = '<:Crestbourne:1570173173796831323>';
const STAFF_BLACKLIST_ROLE_ID = '1570923684216963162';
const IMAGE_ONLY_CHANNEL_ID = '1569130964649517146';
const INFRASTRUCTURE_CHANNEL_ID = '1569015951897268314';
const INFRASTRUCTURE_PING_ROLE_ID = '1557493251668320288';
const AUTOMOD_CHANNEL_ID = '1567639784237568110';

// Server & Role IDs for Appeals & Commands
const MAIN_GUILD_ID = '1567314399583146075';
const LEADERSHIP_PING_ROLE_ID = '1567314538276192436';

// Category Specific Access Roles
const CATEGORY_ROLE_PERMISSIONS = {
    'General Enquiries': ['1567643541016936458', '1570593086143332413', '1567314538276192436'],
    'Fast Track & Careers': ['1567314538276192436', '1570473014745759905'],
    'Report & Administrative': ['1570473014745759905', '1570475243351310336']
};

const TICKET_CATEGORIES = {
    'general_enquiries': null,
    'fast_track': null,
    'report_admin': null
};

const assistanceUsedStore = new Set();
const managerIds = new Set([ADMIN_ID]);
const modUserIds = new Set();
const modRoleIds = new Set(['1567314538276192436', '1557492474765639780']);
const modLogsStore = new Map();
const chatHistoryStore = new Map();

// Client Initialization
const client = new discord.Client({
    intents: [
        discord.GatewayIntentBits.Guilds,
        discord.GatewayIntentBits.GuildMessages,
        discord.GatewayIntentBits.GuildMembers,
        discord.GatewayIntentBits.GuildModeration,
        discord.GatewayIntentBits.MessageContent,
        discord.GatewayIntentBits.GuildWebhooks,
        discord.GatewayIntentBits.GuildVoiceStates
    ]
});

// Dynamic Embed Builder
const buildEmbed = (type, title, description, fields = [], thumbnail = null, image = null) => {
    let color = 0x0055A5;
    if (type === 'success') color = 0x2ECC71;
    if (type === 'warning') color = 0xE67E22;
    if (type === 'error') color = 0xE74C3C;

    const embed = new discord.EmbedBuilder()
        .setTitle(`${BRAND_EMOJI} ${title}`)
        .setDescription(description)
        .setColor(color)
        .setFooter({ text: BOT_FOOTER })
        .setTimestamp();

    if (fields.length > 0) embed.addFields(fields);
    if (thumbnail) embed.setThumbnail(thumbnail);
    if (image) embed.setImage(image);

    return embed;
};

const isManager = (userId) => managerIds.has(userId);
const isMod = (member) => {
    if (!member) return false;
    if (managerIds.has(member.id)) return true;
    if (modUserIds.has(member.id)) return true;
    if (member.roles.cache.some(r => modRoleIds.has(r.id))) return true;
    return member.permissions.has(discord.PermissionFlagsBits.ModerateMembers);
};

const canClaimTicket = (member, channel) => {
    if (managerIds.has(member.id)) return true;
    
    let targetRoles = [];
    if (channel.name.startsWith('general-')) targetRoles = CATEGORY_ROLE_PERMISSIONS['General Enquiries'];
    else if (channel.name.startsWith('fast-track-')) targetRoles = CATEGORY_ROLE_PERMISSIONS['Fast Track & Careers'];
    else if (channel.name.startsWith('report-')) targetRoles = CATEGORY_ROLE_PERMISSIONS['Report & Administrative'];
    
    if (channel.parent) {
        if (channel.parent.name === 'General Enquiries') targetRoles = CATEGORY_ROLE_PERMISSIONS['General Enquiries'];
        else if (channel.parent.name === 'Fast Track & Careers') targetRoles = CATEGORY_ROLE_PERMISSIONS['Fast Track & Careers'];
        else if (channel.parent.name === 'Report & Administrative') targetRoles = CATEGORY_ROLE_PERMISSIONS['Report & Administrative'];
    }

    if (targetRoles.length === 0) return isMod(member);
    return member.roles.cache.some(r => targetRoles.includes(r.id));
};

const addModLog = (userId, action, reason, moderatorTag, duration = null) => {
    const randomString = Math.random().toString(36).substring(2, 7).toUpperCase();
    const caseId = `CASE-${randomString}`;

    if (!modLogsStore.has(userId)) modLogsStore.set(userId, []);
    
    const caseObj = {
        caseId,
        userId,
        action,
        reason,
        moderator: moderatorTag,
        duration: duration || 'N/A',
        status: 'Active',
        timestamp: new Date().toISOString()
    };
    
    modLogsStore.get(userId).push(caseObj);
    return caseObj;
};

const notifyUserDm = async (targetUser, actionTitle, reason, moderatorTag, duration = null, caseId = null, includeAppealButton = false) => {
    try {
        const dmEmbed = new discord.EmbedBuilder()
            .setTitle(`${BRAND_EMOJI} You have received a moderation action`)
            .setDescription(`You have been **${actionTitle}** in **Crestbourne Academy | VC**.`)
            .setColor(0xE74C3C)
            .addFields(
                { name: '🆔 Case ID', value: caseId || 'N/A', inline: true },
                { name: '🛡️ Action', value: actionTitle, inline: true },
                { name: '👤 Punished By', value: moderatorTag, inline: true },
                { name: '⏱️ Duration', value: duration || 'N/A', inline: true },
                { name: '📝 Reason', value: reason || 'No reason provided', inline: false }
            )
            .setFooter({ text: BOT_FOOTER })
            .setTimestamp();

        const components = [];
        if (includeAppealButton) {
            const row = new discord.ActionRowBuilder().addComponents(
                new discord.ButtonBuilder()
                    .setCustomId('start_blacklist_appeal')
                    .setLabel('Appeal Blacklist')
                    .setStyle(discord.ButtonStyle.Primary)
                    .setEmoji('📋')
            );
            components.push(row);
        }

        await targetUser.send({ embeds: [dmEmbed], components }).catch(() => {});
    } catch (e) {
        console.error('[DM NOTIFICATION ERROR] Could not DM user:', e);
    }
};

// --- COMMAND DEFINITIONS ---
const commands = [
    new discord.SlashCommandBuilder()
        .setName('say')
        .setDescription('Makes the bot send a message in a specified channel (Mods/Managers Only).')
        .addChannelOption(o => o.setName('channel').setDescription('The channel to send the message in').setRequired(true))
        .addStringOption(o => o.setName('message').setDescription('The message content for the bot to send').setRequired(true)),

    new discord.SlashCommandBuilder()
        .setName('infrastructure')
        .setDescription('Publishes an infrastructure leak image with reaction prompts and role pings.')
        .addAttachmentOption(o => o.setName('image').setDescription('The leak image file to publish').setRequired(true)),

    new discord.SlashCommandBuilder().setName('topic-change').setDescription('Sends a channel topic change reminder with a private lock button (Mods Only).'),

    new discord.SlashCommandBuilder()
        .setName('cooldownremove')
        .setDescription('Removes the slowmode/cooldown on a specified channel (Mods/Managers Only).')
        .addChannelOption(o => o.setName('channel').setDescription('The channel to remove the cooldown from').setRequired(true)),

    new discord.SlashCommandBuilder()
        .setName('ticket-panel')
        .setDescription('Deploys the Crestbourne Support ticket panel (Managers Only).')
        .addChannelOption(o => o.setName('channel').setDescription('The channel to deploy the ticket panel in').setRequired(true)),

    new discord.SlashCommandBuilder()
        .setName('escalate')
        .setDescription('Escalates the current ticket to Senior Management.')
        .addStringOption(o => o.setName('reason').setDescription('Reason for escalation').setRequired(true)),

    new discord.SlashCommandBuilder()
        .setName('assistance')
        .setDescription('Request assistance from a specific support role within this ticket.')
        .addRoleOption(o => o.setName('role').setDescription('The role you need assistance from').setRequired(true))
        .addStringOption(o => o.setName('reason').setDescription('Reason you need help').setRequired(true)),

    new discord.SlashCommandBuilder().setName('developer').setDescription('Developer command to create a private testing channel & VC (.aera01 only).'),
    new discord.SlashCommandBuilder().setName('add-manager').setDescription('Add a manager (.aera01 only).').addUserOption(o => o.setName('user').setDescription('User to add as manager').setRequired(true)),
    new discord.SlashCommandBuilder().setName('add-mod').setDescription('Add a moderator user or role (Manager only).').addUserOption(o => o.setName('user').setDescription('User to give mod permissions').setRequired(false)).addRoleOption(o => o.setName('role').setDescription('Role to give mod permissions').setRequired(false)),
    new discord.SlashCommandBuilder().setName('remove-mod').setDescription('Remove a moderator (Administrator .aera01 only).').addUserOption(o => o.setName('user').setDescription('User to remove mod from').setRequired(true)),
    new discord.SlashCommandBuilder().setName('roleadd').setDescription('Add a role to a user (Managers Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addRoleOption(o => o.setName('role').setDescription('Role to add').setRequired(true)),
    new discord.SlashCommandBuilder().setName('roleremoved').setDescription('Remove a role from a user (Managers Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addRoleOption(o => o.setName('role').setDescription('Role to remove').setRequired(true)),
    new discord.SlashCommandBuilder().setName('staffblacklist').setDescription('Blacklist a user from staff (Managers Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason for blacklist').setRequired(true)).addStringOption(o => o.setName('appealable').setDescription('Is it appealable?').setRequired(true).addChoices({ name: 'Yes', value: 'Yes' }, { name: 'No', value: 'No' })),
    new discord.SlashCommandBuilder().setName('warn').setDescription('Warn a user (Mods Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)),
    new discord.SlashCommandBuilder().setName('timeout').setDescription('Timeout a user (Mods Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addIntegerOption(o => o.setName('duration').setDescription('Duration in minutes').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)),
    new discord.SlashCommandBuilder().setName('kick').setDescription('Kick a user (Mods Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)),
    new discord.SlashCommandBuilder().setName('ban').setDescription('Permanently ban a user (Mods Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)),
    new discord.SlashCommandBuilder().setName('time-ban').setDescription('Temporarily ban a user (Mods Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)).addStringOption(o => o.setName('duration').setDescription('Duration (e.g. 1d, 2h)').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)),
    new discord.SlashCommandBuilder()
        .setName('purge')
        .setDescription('Purge messages from a specific channel (Mods Only).')
        .addChannelOption(o => o.setName('channel').setDescription('Target channel to purge messages from').setRequired(true))
        .addIntegerOption(o => o.setName('amount').setDescription('Number of messages to delete (1-100)').setRequired(true)),
    new discord.SlashCommandBuilder().setName('case-lookup').setDescription('Lookup a specific moderation case by Case ID (Mods Only).').addStringOption(o => o.setName('case_id').setDescription('Case ID (e.g. CASE-4A9X2)').setRequired(true)),
    new discord.SlashCommandBuilder().setName('history').setDescription('Shows moderation logs history for a user (Mods Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)),
    new discord.SlashCommandBuilder().setName('chat-history').setDescription('Shows chat message history for a user (Mods Only).').addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true)),
    new discord.SlashCommandBuilder().setName('serverinfo').setDescription('Shows Crestbourne Academy | VC server information and stats.')
].map(c => c.toJSON());

const rest = new discord.REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
(async () => {
    try {
        console.log('Registering Crestbourne Academy | VC guild slash commands...');
        await rest.put(discord.Routes.applicationGuildCommands(process.env.CLIENT_ID, MAIN_GUILD_ID), { body: commands });
        await rest.put(discord.Routes.applicationCommands(process.env.CLIENT_ID), { body: [] });
        console.log('Commands successfully deployed instantly to server and global duplicates cleared!');
    } catch (err) {
        console.error('[WARNING] Failed to deploy commands automatically:', err.message);
    }
})();

// --- MESSAGE EVENT LISTENERS ---
client.on('messageCreate', async message => {
    if (message.author.bot || !message.guild) return;

    // --- PREFIX COMMAND: !staffapply ---
    if (message.content.trim() === '!staffapply') {
        try {
            await message.delete().catch(() => {});

            const staffApplyEmbed = new discord.EmbedBuilder()
                .setTitle('Staffing Applications')
                .setDescription(
                    `1 - Full Teaching Name:\n` +
                    `2 - Roblox Username:\n` +
                    `3 - What are you applying for?\n` +
                    `4 - Will you be active 3–4 days a week in session and the Discord?\n` +
                    `5 - Do you understand you have to be 13+?\n\n` +
                    `Questions:\n` +
                    `6 - Why have you chosen to apply for this position?\n` +
                    `7 - What could Crestbourne benefit from you?\n` +
                    `8 - How many sessions can you attend a week?\n` +
                    `9 - Please state your previous/current experiences:\n` +
                    `10 - Why do you think you would be good for the role?\n` +
                    `11 - What can you bring to the team?\n` +
                    `12 - What qualities make you best for this role?\n\n` +
                    `Signed,\n` +
                    `**Staffing & Recruitment Team.**`
                )
                .setColor(0x2c4134)
                .setFooter({ text: BOT_FOOTER })
                .setTimestamp();

            await message.channel.send({ embeds: [staffApplyEmbed] });
        } catch (err) {
            console.error('[STAFF APPLY ERROR]', err);
        }
        return;
    }

    if (message.channel.name === 'testing' && (message.content.trim() === 'Development End.' || message.content.trim() === 'Development end.')) {
        if (message.author.id === ADMIN_ID) {
            try {
                await message.channel.send('🔒 Shutting down and deleting testing channels and VC...');
                const voiceChan = message.guild.channels.cache.find(c => c.name === 'testing' && c.type === discord.ChannelType.GuildVoice);
                setTimeout(async () => {
                    if (voiceChan) await voiceChan.delete().catch(() => {});
                    await message.channel.delete().catch(() => {});
                }, 1500);
            } catch (err) {
                console.error('[DEV CHANNEL DELETE ERROR]', err);
            }
            return;
        } else {
            await message.reply({ content: '❌ Only .aera01 can close and delete this testing channel using that phrase.' }).catch(() => {});
            return;
        }
    }

    if (message.channel.id === IMAGE_ONLY_CHANNEL_ID) {
        if (!isMod(message.member)) {
            const hasImageAttachment = message.attachments.size > 0 && 
                Array.from(message.attachments.values()).some(att => att.contentType && att.contentType.startsWith('image'));
            const hasImageEmbed = message.embeds.some(embed => embed.image || embed.thumbnail);

            if (!hasImageAttachment && !hasImageEmbed) {
                try {
                    await message.delete().catch(() => {});
                    const warnMsg = await message.channel.send({
                        content: `<@${message.author.id}> This channel is image-only! Text-only messages are not allowed.`
                    });
                    setTimeout(() => { warnMsg.delete().catch(() => {}); }, 6000);
                } catch (err) {
                    console.error('[IMAGE-ONLY AUTOMOD ERROR]', err);
                }
                return;
            }
        }
    }

    if (!chatHistoryStore.has(message.author.id)) chatHistoryStore.set(message.author.id, []);
    const userHistory = chatHistoryStore.get(message.author.id);
    userHistory.push({
        channelName: message.channel.name,
        channelId: message.channel.id,
        content: message.content,
        timestamp: new Date().toISOString()
    });
    if (userHistory.length > 50) userHistory.shift();
});

// --- INTERACTION CREATE HANDLER ---
client.on('interactionCreate', async interaction => {
    if (interaction.isStringSelectMenu() && interaction.customId === 'ticket_select_menu') {
        const selectedValue = interaction.values[0];
        const guild = interaction.guild;
        const user = interaction.user;

        let categoryKey = 'General';
        let discordCategoryId = TICKET_CATEGORIES[selectedValue];

        if (selectedValue === 'fast_track') categoryKey = 'Fast-Track';
        else if (selectedValue === 'report_admin') categoryKey = 'Report';
        else if (selectedValue === 'general_enquiries') categoryKey = 'General';

        await interaction.reply({ content: '⏳ Creating your private ticket channel...', flags: discord.MessageFlags.Ephemeral });

        try {
            const ticketChannel = await guild.channels.create({
                name: `${categoryKey}-${user.username}`.toLowerCase().replace(/[^a-z0-9]/g, '-'),
                type: discord.ChannelType.GuildText,
                parent: discordCategoryId || null,
                permissionOverwrites: [
                    { id: guild.roles.everyone.id, deny: [discord.PermissionFlagsBits.ViewChannel] },
                    { id: user.id, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ReadMessageHistory] },
                    { id: client.user.id, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ManageChannels] }
                ]
            });

            const welcomeEmbed = new discord.EmbedBuilder()
                .setTitle(`${BRAND_EMOJI} Ticket: ${categoryKey}`)
                .setDescription(`Welcome <@${user.id}>!\n\nOur team will be with you shortly. Please describe your enquiry in detail below.\n\nUse the buttons below to manage or close this ticket when finished.`)
                .setColor(0x0055A5)
                .setTimestamp();

            const controlRow = new discord.ActionRowBuilder().addComponents(
                new discord.ButtonBuilder().setCustomId('claim_ticket_btn').setLabel('Claim Ticket').setStyle(discord.ButtonStyle.Primary).setEmoji('🙋‍♂️'),
                new discord.ButtonBuilder().setCustomId('close_ticket_btn').setLabel('Close Ticket').setStyle(discord.ButtonStyle.Danger).setEmoji('🔒'),
                new discord.ButtonBuilder().setCustomId('transcript_ticket_btn').setLabel('Save Transcript').setStyle(discord.ButtonStyle.Secondary).setEmoji('📄')
            );

            await ticketChannel.send({
                content: `<@${user.id}>`,
                embeds: [welcomeEmbed],
                components: [controlRow]
            });

            return interaction.followUp({ content: `✅ Your ticket has been created: <#${ticketChannel.id}>`, flags: discord.MessageFlags.Ephemeral });
        } catch (err) {
            console.error('[TICKET CREATION ERROR]', err);
            return interaction.followUp({ content: '❌ Failed to create your ticket channel. Please check bot permissions.', flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (interaction.isButton() && (interaction.customId === 'claim_ticket_btn' || interaction.customId === 'close_ticket_btn' || interaction.customId === 'transcript_ticket_btn')) {
        if (interaction.customId === 'claim_ticket_btn') {
            if (!canClaimTicket(interaction.member, interaction.channel)) {
                return interaction.reply({ content: '❌ You do not have the required category role to claim this ticket.', flags: discord.MessageFlags.Ephemeral });
            }

            const message = interaction.message;
            const originalRow = message.components[0];

            const updatedComponents = originalRow.components.map(button => {
                if (button.data.custom_id === 'claim_ticket_btn') {
                    return discord.ButtonBuilder.from(button)
                        .setLabel(`Claimed by ${interaction.user.username}`)
                        .setStyle(discord.ButtonStyle.Success)
                        .setDisabled(true);
                }
                return discord.ButtonBuilder.from(button);
            });

            const newRow = new discord.ActionRowBuilder().addComponents(updatedComponents);

            await interaction.update({ components: [newRow] });
            return interaction.followUp({ content: `🙋‍♂️ This ticket has been claimed by <@${interaction.user.id}>.` });
        }

        if (interaction.customId === 'close_ticket_btn') {
            if (!isMod(interaction.member) && !interaction.channel.name.includes(interaction.user.username.toLowerCase())) {
                return interaction.reply({ content: '❌ You do not have permission to close this ticket.', flags: discord.MessageFlags.Ephemeral });
            }

            await interaction.reply({ content: '🔒 Generating transcript, sending to user, and closing ticket in 5 seconds...' });
            const targetChannel = interaction.channel;

            try {
                const messages = await targetChannel.messages.fetch({ limit: 100 });
                const sortedMessages = Array.from(messages.values()).reverse();

                let transcriptText = `=== CRESTBOURNE ACADEMY | TICKET TRANSCRIPT ===\n`;
                transcriptText += `Channel: #${targetChannel.name}\n`;
                transcriptText += `Closed by: ${interaction.user.tag}\n`;
                transcriptText += `Date: ${new Date().toUTCString()}\n\n`;

                sortedMessages.forEach(m => {
                    const time = new Date(m.createdTimestamp).toISOString();
                    transcriptText += `[${time}] ${m.author.tag}: ${m.content}\n`;
                });

                const buffer = Buffer.from(transcriptText, 'utf-8');
                const transcriptAttachment = new discord.AttachmentBuilder(buffer, { name: `transcript-${targetChannel.name}.txt` });

                const channelNameParts = targetChannel.name.split('-');
                const targetMemberName = channelNameParts[channelNameParts.length - 1];
                
                let ticketOwner = interaction.guild.members.cache.find(m => m.user.username.toLowerCase() === targetMemberName.toLowerCase());
                if (!ticketOwner) {
                    try {
                        const fetchedMembers = await interaction.guild.members.fetch();
                        ticketOwner = fetchedMembers.find(m => m.user.username.toLowerCase() === targetMemberName.toLowerCase());
                    } catch (e) {}
                }

                if (ticketOwner) {
                    await ticketOwner.send({
                        content: `📄 Here is the transcript for your ticket in **Crestbourne Academy | VC** (\`#${targetChannel.name}\`):`,
                        files: [transcriptAttachment]
                    }).catch(() => {});
                }
            } catch (err) {
                console.error('[TRANSCRIPT GENERATION ERROR]', err);
            }

            setTimeout(() => {
                if (targetChannel && typeof targetChannel.delete === 'function') {
                    targetChannel.delete().catch(() => {});
                }
            }, 5000);

        } else if (interaction.customId === 'transcript_ticket_btn') {
            if (!isMod(interaction.member)) {
                return interaction.reply({ content: '❌ Only moderators can generate transcripts manually.', flags: discord.MessageFlags.Ephemeral });
            }
            return interaction.reply({ content: '📄 Transcripts are automatically generated and sent when closing tickets.', flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (interaction.isButton() && interaction.customId === 'view_roles_btn') {
        const rolesList = interaction.guild.roles.cache
            .sort((a, b) => b.position - a.position)
            .map(r => `<@&${r.id}>`)
            .join(' ');
        
        const rolesEmbed = new discord.EmbedBuilder()
            .setTitle(`Roles [${interaction.guild.roles.cache.size}]`)
            .setDescription(rolesList.length > 4000 ? rolesList.slice(0, 3996) + '...' : rolesList)
            .setColor(0x0055A5)
            .setTimestamp();

        return interaction.reply({ embeds: [rolesEmbed], flags: discord.MessageFlags.Ephemeral });
    }

    if (interaction.isButton() && interaction.customId === 'start_blacklist_appeal') {
        await interaction.reply({ content: '📋 Creating your blacklist appeal channel...', flags: discord.MessageFlags.Ephemeral });

        try {
            const mainGuild = await client.guilds.fetch(MAIN_GUILD_ID).catch(() => null);
            if (!mainGuild) {
                return interaction.followUp({ content: '❌ Could not find the main appeal server.', flags: discord.MessageFlags.Ephemeral });
            }

            const cleanName = interaction.user.username.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
            const channelName = `${cleanName}-appeal`;

            const appealChannel = await mainGuild.channels.create({
                name: channelName,
                type: discord.ChannelType.GuildText,
                permissionOverwrites: [
                    { id: mainGuild.roles.everyone.id, deny: [discord.PermissionFlagsBits.ViewChannel] },
                    { id: interaction.user.id, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ReadMessageHistory] },
                    { id: LEADERSHIP_PING_ROLE_ID, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ReadMessageHistory] },
                    { id: client.user.id, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ReadMessageHistory] }
                ]
            });

            const appealPlainQuestions = 
`**New Staff Blacklist Appeal Ticket**
Submitted by: <@${interaction.user.id}>

Please answer the following questions below in this channel:

1. **Discord username/ID:**
2. **Who blacklisted you?:**
3. **Why do you believe you should be unblacklisted?:**
4. **Do you agree your blacklist can be denied at any time by SLT discretion?:**
5. **Do you agree that making a troll appeal will result in your blacklist being unappealable?:**`;

            const actionRow = new discord.ActionRowBuilder().addComponents(
                new discord.ButtonBuilder().setCustomId(`accept_appeal_${interaction.user.id}`).setLabel('Accept Appeal').setStyle(discord.ButtonStyle.Success).setEmoji('✅'),
                new discord.ButtonBuilder().setCustomId(`deny_appeal_${interaction.user.id}`).setLabel('Deny Appeal').setStyle(discord.ButtonStyle.Danger).setEmoji('❌'),
                new discord.ButtonBuilder().setCustomId(`close_appeal_${interaction.user.id}`).setLabel('Close Appeal').setStyle(discord.ButtonStyle.Secondary).setEmoji('🔒')
            );

            await appealChannel.send({
                content: `<@${interaction.user.id}> <@&${LEADERSHIP_PING_ROLE_ID}> — New Blacklist Appeal created!`,
                components: [actionRow],
                allowedMentions: { roles: [LEADERSHIP_PING_ROLE_ID], users: [interaction.user.id] }
            });

            await appealChannel.send({ content: appealPlainQuestions });

            return interaction.followUp({ content: `✅ Your blacklist appeal channel has been created successfully in the main server: <#${appealChannel.id}>`, flags: discord.MessageFlags.Ephemeral });
        } catch (err) {
            console.error('[BLACKLIST APPEAL CHANNEL CREATION ERROR]', err);
            return interaction.followUp({ content: '❌ Failed to create your appeal channel. Please make sure you are in the main server so permissions can be assigned.', flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (interaction.isButton() && (
        interaction.customId.startsWith('accept_appeal_') || 
        interaction.customId.startsWith('deny_appeal_') || 
        interaction.customId.startsWith('close_appeal_')
    )) {
        if (!isMod(interaction.member)) {
            return interaction.reply({ content: '❌ You must be a moderator or member of SLT to manage appeals.', flags: discord.MessageFlags.Ephemeral });
        }

        const parts = interaction.customId.split('_');
        const actionType = parts[0];
        const targetUserId = parts[2];
        const targetUser = await client.users.fetch(targetUserId).catch(() => null);

        if (actionType === 'accept') {
            try {
                const mainGuild = await client.guilds.fetch(MAIN_GUILD_ID).catch(() => null);
                if (mainGuild) {
                    const member = await mainGuild.members.fetch(targetUserId).catch(() => null);
                    if (member) {
                        await member.roles.remove(STAFF_BLACKLIST_ROLE_ID).catch(() => {});
                    }
                }
                if (targetUser) {
                    await targetUser.send({ embeds: [buildEmbed('success', 'Appeal Accepted', `${BRAND_EMOJI} Your staff blacklist appeal has been **accepted** and your staff blacklisted role has been removed.`)] }).catch(() => {});
                }
                await interaction.reply({ content: '✅ Appeal accepted. User notified and role removed.' });
                const appealChan = interaction.channel;
                setTimeout(() => {
                    if (appealChan && typeof appealChan.delete === 'function') appealChan.delete().catch(() => {});
                }, 5000);
            } catch (e) {
                await interaction.reply({ content: '❌ Failed to complete acceptance actions.', flags: discord.MessageFlags.Ephemeral });
            }
        } else if (actionType === 'deny') {
            try {
                if (targetUser) {
                    await targetUser.send({ embeds: [buildEmbed('error', 'Appeal Denied', `${BRAND_EMOJI} Your staff blacklist appeal has been **denied** by SLT.`)] }).catch(() => {});
                }
                await interaction.reply({ content: '❌ Appeal denied. User notified.' });
                const appealChan = interaction.channel;
                setTimeout(() => {
                    if (appealChan && typeof appealChan.delete === 'function') appealChan.delete().catch(() => {});
                }, 5000);
            } catch (e) {
                await interaction.reply({ content: '❌ Failed to complete denial actions.', flags: discord.MessageFlags.Ephemeral });
            }
        } else if (actionType === 'close') {
            const modal = new discord.ModalBuilder()
                .setCustomId(`close_modal_${targetUserId}`)
                .setTitle('Close Appeal Reason');

            const reasonInput = new discord.TextInputBuilder()
                .setCustomId('close_reason')
                .setLabel('Reason for closing appeal')
                .setStyle(discord.TextInputStyle.Paragraph)
                .setRequired(true);

            modal.addComponents(new discord.ActionRowBuilder().addComponents(reasonInput));
            return await interaction.showModal(modal);
        }
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('close_modal_')) {
        const targetUserId = interaction.customId.split('_')[2];
        const reason = interaction.fields.getTextInputValue('close_reason');
        const targetUser = await client.users.fetch(targetUserId).catch(() => null);

        if (targetUser) {
            await targetUser.send({ embeds: [buildEmbed('warning', 'Appeal Closed', `${BRAND_EMOJI} Your blacklist appeal has been **closed**.\n**Reason:** ${reason}`)] }).catch(() => {});
        }

        await interaction.reply({ content: `🔒 Appeal closed. Reason: ${reason}` });
        const appealChan = interaction.channel;
        setTimeout(() => {
            if (appealChan && typeof appealChan.delete === 'function') appealChan.delete().catch(() => {});
        }, 5000);
    }

    if (interaction.isButton() && (interaction.customId.startsWith('case_void_') || interaction.customId.startsWith('case_edit_'))) {
        if (!isMod(interaction.member)) {
            return interaction.reply({ content: '❌ Only moderators can modify cases.', flags: discord.MessageFlags.Ephemeral });
        }

        const [action, , caseId] = interaction.customId.split('_');
        let foundCase = null;
        for (const cases of modLogsStore.values()) {
            const c = cases.find(x => x.caseId === caseId);
            if (c) {
                foundCase = c;
                break;
            }
        }

        if (!foundCase) {
            return interaction.reply({ content: '❌ Case not found in storage.', flags: discord.MessageFlags.Ephemeral });
        }

        if (action === 'void') {
            foundCase.status = 'Voided';
            return interaction.update({
                embeds: [buildEmbed('warning', `Case Voided [${caseId}]`, `This case has been **voided** by <@${interaction.user.id}>.\n\n**Action:** ${foundCase.action}\n**Reason:** ${foundCase.reason}\n**Status:** Voided`)],
                components: []
            });
        } else if (action === 'edit') {
            const modal = new discord.ModalBuilder()
                .setCustomId(`edit_case_modal_${caseId}`)
                .setTitle(`Edit Case ${caseId}`);

            const reasonInput = new discord.TextInputBuilder()
                .setCustomId('new_reason')
                .setLabel('New Reason / Details')
                .setValue(foundCase.reason)
                .setStyle(discord.TextInputStyle.Paragraph)
                .setRequired(true);

            modal.addComponents(new discord.ActionRowBuilder().addComponents(reasonInput));
            return await interaction.showModal(modal);
        }
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('edit_case_modal_')) {
        const caseId = interaction.customId.split('_')[3];
        const newReason = interaction.fields.getTextInputValue('new_reason');

        let foundCase = null;
        for (const cases of modLogsStore.values()) {
            const c = cases.find(x => x.caseId === caseId);
            if (c) {
                foundCase = c;
                break;
            }
        }

        if (foundCase) {
            foundCase.reason = newReason;
            return interaction.reply({ embeds: [buildEmbed('success', `Case Updated [${caseId}]`, `Successfully updated reason to:\n> ${newReason}`)], flags: discord.MessageFlags.Ephemeral });
        }
        return interaction.reply({ content: '❌ Case not found.', flags: discord.MessageFlags.Ephemeral });
    }

    if (interaction.isButton() && (interaction.customId.startsWith('lock_channel_') || interaction.customId.startsWith('unlock_channel_'))) {
        const parts = interaction.customId.split('_');
        const actionType = parts[0];
        const allowedModId = parts[2];

        if (actionType === 'lock') {
            if (interaction.user.id !== allowedModId && !isManager(interaction.user.id)) {
                return interaction.reply({ content: '❌ Only the moderator who ran the command can lock this channel.', flags: discord.MessageFlags.Ephemeral });
            }

            try {
                await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: false });
                const unlockRow = new discord.ActionRowBuilder().addComponents(
                    new discord.ButtonBuilder().setCustomId(`unlock_channel_${allowedModId}`).setLabel('Unlock Channel').setStyle(discord.ButtonStyle.Success).setEmoji('🔓')
                );
                await interaction.update({ content: `🔒 **Channel Locked** by <@${interaction.user.id}>.`, components: [unlockRow] });
            } catch (err) {
                console.error('[CHANNEL LOCK ERROR]', err);
                return interaction.reply({ content: '❌ Failed to lock the channel.', flags: discord.MessageFlags.Ephemeral });
            }
        } else if (actionType === 'unlock') {
            if (!isManager(interaction.user.id)) {
                return interaction.reply({ content: '❌ Only managers can unlock this channel.', flags: discord.MessageFlags.Ephemeral });
            }

            try {
                await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: null });
                await interaction.update({ content: `🔓 **Channel Unlocked** by manager <@${interaction.user.id}>.`, components: [] });
            } catch (err) {
                console.error('[CHANNEL UNLOCK ERROR]', err);
                return interaction.reply({ content: '❌ Failed to unlock the channel.', flags: discord.MessageFlags.Ephemeral });
            }
        }
    }

    if (!interaction.isChatInputCommand()) return;

    const { commandName, options, user, guild, member, channel } = interaction;

    if (commandName === 'cooldownremove') {
        if (!isMod(member)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'You must be a Moderator or Manager to use this command.')], flags: discord.MessageFlags.Ephemeral });
        }

        const targetChannel = options.getChannel('channel');
        if (!targetChannel || !targetChannel.isTextBased()) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Invalid Channel', 'Please select a valid text channel.')], flags: discord.MessageFlags.Ephemeral });
        }

        try {
            await targetChannel.setRateLimitPerUser(0, `Cooldown removed by ${user.tag}`);
            return interaction.reply({ embeds: [buildEmbed('success', 'Cooldown Removed', `Successfully removed the slowmode/cooldown on <#${targetChannel.id}>.`)], flags: discord.MessageFlags.Ephemeral });
        } catch (err) {
            console.error('[COOLDOWN REMOVE ERROR]', err);
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to remove the cooldown on that channel. Please check bot permissions.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'ticket-panel') {
        if (!isManager(user.id)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'Only Managers can deploy the ticket panel.')], flags: discord.MessageFlags.Ephemeral });
        }

        const targetChannel = options.getChannel('channel');
        if (!targetChannel || !targetChannel.isTextBased()) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Invalid Channel', 'Please select a valid text channel.')], flags: discord.MessageFlags.Ephemeral });
        }

        await interaction.deferReply({ flags: discord.MessageFlags.Ephemeral });

        try {
            async function getOrCreateCategory(categoryName) {
                let existing = guild.channels.cache.find(c => c.type === discord.ChannelType.GuildCategory && c.name.toLowerCase() === categoryName.toLowerCase());
                
                const allowedRoleIds = CATEGORY_ROLE_PERMISSIONS[categoryName] || [];
                const permissionOverwrites = [
                    { id: guild.roles.everyone.id, deny: [discord.PermissionFlagsBits.ViewChannel] }
                ];

                allowedRoleIds.forEach(roleId => {
                    permissionOverwrites.push({
                        id: roleId,
                        allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ReadMessageHistory]
                    });
                });

                if (!existing) {
                    existing = await guild.channels.create({
                        name: categoryName,
                        type: discord.ChannelType.GuildCategory,
                        permissionOverwrites: permissionOverwrites
                    });
                } else {
                    await existing.permissionOverwrites.set(permissionOverwrites).catch(() => {});
                }
                return existing.id;
            }

            TICKET_CATEGORIES['general_enquiries'] = await getOrCreateCategory('General Enquiries');
            TICKET_CATEGORIES['fast_track'] = await getOrCreateCategory('Fast Track & Careers');
            TICKET_CATEGORIES['report_admin'] = await getOrCreateCategory('Report & Administrative');

            const panelEmbed = new discord.EmbedBuilder()
                .setTitle(`${BRAND_EMOJI} Crestbourne Support`)
                .setDescription(
                    `**Crestbourne Academy Support Center**\n` +
                    `Please choose the option that matches your enquiry.\n\n` +
                    `Each option will open a private ticket with our Senior Leadership Team. We will get back to you as soon as possible so please be patient.\n\n` +
                    `**Fast Track & Careers**\n` +
                    `This section is for individuals interested in joining our staff team. Please fill out the form and we will get back to you shortly.\n\n` +
                    `**Report & Administrative**\n` +
                    `This section is dedicated to submitting reports or raising concerns regarding behaviour, rule violations, or issues within the school community. Please provide as much detail as possible.\n\n` +
                    `**General Enquiries**\n` +
                    `This section is for people with questions relating to the school, our community or our operations. This is also where you can request a partnership.`
                )
                .setColor(0x2ECC71)
                .setFooter({ text: 'Powered by tickets.bot emulation system' })
                .setTimestamp();

            const selectMenu = new discord.StringSelectMenuBuilder()
                .setCustomId('ticket_select_menu')
                .setPlaceholder('Select a topic...')
                .addOptions([
                    {
                        label: 'General Enquiries',
                        description: 'General school questions and partnership requests.',
                        value: 'general_enquiries',
                        emoji: '1571097586776150047'
                    },
                    {
                        label: 'Fast Track & Careers',
                        description: 'Apply for staff positions.',
                        value: 'fast_track',
                        emoji: '1570173173796831323'
                    },
                    {
                        label: 'Report & Administrative',
                        description: 'Report rule violations or community concerns.',
                        value: 'report_admin',
                        emoji: '1571096556449570936'
                    }
                ]);

            const row = new discord.ActionRowBuilder().addComponents(selectMenu);

            await targetChannel.send({ embeds: [panelEmbed], components: [row] });
            return interaction.editReply({ content: `✅ Role-based categories created/updated and ticket panel successfully deployed to <#${targetChannel.id}>!` });
        } catch (err) {
            console.error('[TICKET PANEL SETUP ERROR]', err);
            return interaction.editReply({ content: `❌ Failed to configure role categories: \`${err.message}\`. Make sure the bot has "Manage Channels" permissions and its role is higher than the roles it's trying to assign.` });
        }
    }

    if (commandName === 'escalate') {
        if (!channel.name.includes('-') || !isMod(member)) {
            return interaction.reply({ content: '❌ This command can only be used inside active ticket channels by staff.', flags: discord.MessageFlags.Ephemeral });
        }

        const reason = options.getString('reason');
        const escalateEmbed = new discord.EmbedBuilder()
            .setTitle(`${BRAND_EMOJI} Ticket Escalated`)
            .setDescription(`This ticket has been escalated by <@${user.id}>.\n\n**Reason:** ${reason}`)
            .setColor(0xE67E22)
            .setTimestamp();

        await channel.send({ content: `<@&${LEADERSHIP_PING_ROLE_ID}> — Ticket Escalation Notice`, embeds: [escalateEmbed] });
        return interaction.reply({ content: '🚀 Ticket successfully escalated to Senior Management.', flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'assistance') {
        if (!channel.name.includes('-')) {
            return interaction.reply({ content: '❌ This command can only be used inside ticket channels.', flags: discord.MessageFlags.Ephemeral });
        }

        if (assistanceUsedStore.has(channel.id)) {
            return interaction.reply({ content: '❌ Assistance has already been requested once in this ticket to prevent role spamming.', flags: discord.MessageFlags.Ephemeral });
        }

        const targetRole = options.getRole('role');
        const reason = options.getString('reason');

        assistanceUsedStore.add(channel.id);

        const assistanceEmbed = new discord.EmbedBuilder()
            .setTitle(`${BRAND_EMOJI} Assistance Requested`)
            .setDescription(`Requested by: <@${user.id}>\n\n**Reason:** ${reason}`)
            .setColor(0x0055A5)
            .setTimestamp();

        await channel.send({
            content: `<@&${targetRole.id}> — Assistance requested in this ticket!`,
            embeds: [assistanceEmbed],
            allowedMentions: { roles: [targetRole.id] }
        });

        return interaction.reply({ content: `✅ Successfully requested assistance from <@&${targetRole.id}>.`, flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'say') {
        if (!isMod(member)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'You must be a Moderator or Manager to use this command.')], flags: discord.MessageFlags.Ephemeral });
        }
        const targetChannel = options.getChannel('channel');
        const messageText = options.getString('message');
        if (!targetChannel || !targetChannel.isTextBased()) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Invalid Channel', 'Please select a valid text channel.')], flags: discord.MessageFlags.Ephemeral });
        }
        try {
            await targetChannel.send({ content: messageText });
            return interaction.reply({ content: `✅ Message sent successfully in <#${targetChannel.id}>.`, flags: discord.MessageFlags.Ephemeral });
        } catch (err) {
            console.error('[SAY COMMAND ERROR]', err);
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to send the message in that channel.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'infrastructure') {
        if (!isMod(member)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'You must be a Moderator or Manager to use this command.')], flags: discord.MessageFlags.Ephemeral });
        }
        const attachment = options.getAttachment('image');
        if (!attachment || !attachment.contentType?.startsWith('image')) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Invalid File', 'Please attach a valid image file.')], flags: discord.MessageFlags.Ephemeral });
        }
        try {
            const targetChannel = await guild.channels.fetch(INFRASTRUCTURE_CHANNEL_ID).catch(() => null);
            if (!targetChannel || !targetChannel.isTextBased()) {
                return interaction.reply({ embeds: [buildEmbed('error', 'Channel Error', 'Could not locate the target infrastructure channel.')], flags: discord.MessageFlags.Ephemeral });
            }
            const messageContent = `||-# CC: <@&${INFRASTRUCTURE_PING_ROLE_ID}>||\n-# 5 Reactions for another leak`;
            const sentMessage = await targetChannel.send({
                content: messageContent,
                files: [attachment.url],
                allowedMentions: { roles: [INFRASTRUCTURE_PING_ROLE_ID] }
            });
            await sentMessage.react('1570173173796831323');
            return interaction.reply({ content: `✅ Infrastructure leak successfully published to <#${INFRASTRUCTURE_CHANNEL_ID}>!`, flags: discord.MessageFlags.Ephemeral });
        } catch (err) {
            console.error('[INFRASTRUCTURE COMMAND ERROR]', err);
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to publish the infrastructure leak.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'topic-change') {
        if (!isMod(member)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'You must be a Moderator or Manager to use this command.')], flags: discord.MessageFlags.Ephemeral });
        }
        const alertText = '🔔 Please change the topic in this channel. Failure to do so will result in moderation.';
        const lockButtonRow = new discord.ActionRowBuilder().addComponents(
            new discord.ButtonBuilder().setCustomId(`lock_channel_${user.id}`).setLabel('Lock Channel').setStyle(discord.ButtonStyle.Danger).setEmoji('🔒')
        );
        await channel.send({ content: alertText });
        return interaction.reply({ content: '📌 Topic change notice sent. Use the button below to lock this channel if necessary:', components: [lockButtonRow], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'developer') {
        if (user.id !== ADMIN_ID) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'This command can only be run by .aera01.')], flags: discord.MessageFlags.Ephemeral });
        }
        try {
            const existingChannel = guild.channels.cache.find(c => c.name === 'testing' && c.type === discord.ChannelType.GuildText);
            if (existingChannel) {
                return interaction.reply({ embeds: [buildEmbed('warning', 'Channel Exists', `The testing channel already exists: <#${existingChannel.id}>`)], flags: discord.MessageFlags.Ephemeral });
            }
            const testingChannel = await guild.channels.create({
                name: 'testing',
                type: discord.ChannelType.GuildText,
                permissionOverwrites: [
                    { id: guild.roles.everyone.id, deny: [discord.PermissionFlagsBits.ViewChannel] },
                    { id: ADMIN_ID, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ReadMessageHistory] },
                    { id: client.user.id, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages, discord.PermissionFlagsBits.ManageChannels] }
                ]
            });
            await guild.channels.create({
                name: 'testing',
                type: discord.ChannelType.GuildVoice,
                permissionOverwrites: [
                    { id: guild.roles.everyone.id, deny: [discord.PermissionFlagsBits.ViewChannel] },
                    { id: ADMIN_ID, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.Connect, discord.PermissionFlagsBits.Speak] },
                    { id: client.user.id, allow: [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.Connect, discord.PermissionFlagsBits.Speak] }
                ]
            });
            await testingChannel.send(`🛠️ Testing channel & VC created for <@${ADMIN_ID}>.\nTo close and delete both channels, simply type **Development End.** in this chat.`);
            return interaction.reply({ embeds: [buildEmbed('success', 'Testing Channel & VC Created', `Successfully created private testing channel <#${testingChannel.id}> and Voice Channel for .aera01.`)], flags: discord.MessageFlags.Ephemeral });
        } catch (err) {
            console.error('[DEVELOPER CHANNEL ERROR]', err);
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to create testing channels.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'add-manager') {
        if (user.id !== ADMIN_ID) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'Only Academy Administrator (.aera01) can add managers.')], flags: discord.MessageFlags.Ephemeral });
        }
        const target = options.getUser('user');
        managerIds.add(target.id);
        return interaction.reply({ embeds: [buildEmbed('success', 'Manager Added', `Successfully added <@${target.id}> as a Manager.`)], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'add-mod') {
        if (!isManager(user.id)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'Only Managers can add moderators.')], flags: discord.MessageFlags.Ephemeral });
        }
        const targetUser = options.getUser('user');
        const targetRole = options.getRole('role');
        if (!targetUser && !targetRole) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Missing Input', 'Please specify either a user or a role to grant moderator permissions.')], flags: discord.MessageFlags.Ephemeral });
        }
        let successMsg = 'Successfully added moderator permissions for:';
        if (targetUser) {
            modUserIds.add(targetUser.id);
            successMsg += `\n• User: <@${targetUser.id}>`;
        }
        if (targetRole) {
            modRoleIds.add(targetRole.id);
            successMsg += `\n• Role: <@&${targetRole.id}>`;
        }
        return interaction.reply({ embeds: [buildEmbed('success', 'Moderator Added', successMsg)], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'remove-mod') {
        if (user.id !== ADMIN_ID) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'Only Administrator (.aera01) can remove moderators.')], flags: discord.MessageFlags.Ephemeral });
        }
        const target = options.getUser('user');
        modUserIds.delete(target.id);
        return interaction.reply({ embeds: [buildEmbed('success', 'Moderator Removed', `Successfully removed <@${target.id}> from moderators.`)], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'roleadd' || commandName === 'roleremoved') {
        if (!isManager(user.id)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'Only Managers can use role management commands.')], flags: discord.MessageFlags.Ephemeral });
        }
        const targetUser = options.getUser('user');
        const targetRole = options.getRole('role');
        try {
            const targetMember = await guild.members.fetch(targetUser.id).catch(() => null);
            if (!targetMember) {
                return interaction.reply({ embeds: [buildEmbed('error', 'User Not Found', 'Could not find that user in this server.')], flags: discord.MessageFlags.Ephemeral });
            }
            if (commandName === 'roleadd') {
                await targetMember.roles.add(targetRole);
                return interaction.reply({ embeds: [buildEmbed('success', 'Role Added', `Successfully added role <@&${targetRole.id}> to <@${targetUser.id}>.`)], flags: discord.MessageFlags.Ephemeral });
            } else {
                await targetMember.roles.remove(targetRole);
                return interaction.reply({ embeds: [buildEmbed('success', 'Role Removed', `Successfully removed role <@&${targetRole.id}> from <@${targetUser.id}>.`)], flags: discord.MessageFlags.Ephemeral });
            }
        } catch (err) {
            console.error('[ROLE MANAGEMENT ERROR]', err);
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to modify roles. Please check bot role hierarchy and permissions.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'staffblacklist') {
        if (!isManager(user.id)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'Only Managers can use /staffblacklist.')], flags: discord.MessageFlags.Ephemeral });
        }
        const targetUser = options.getUser('user');
        const reason = options.getString('reason');
        const appealable = options.getString('appealable');

        try {
            const targetMember = await guild.members.fetch(targetUser.id).catch(() => null);
            if (targetMember) {
                await targetMember.roles.add(STAFF_BLACKLIST_ROLE_ID);
            }
            const cObj = addModLog(targetUser.id, 'Staff Blacklist', reason, user.tag);
            await notifyUserDm(targetUser, 'Staff Blacklisted', `Reason: ${reason}\nAppealable: ${appealable}`, user.tag, null, cObj.caseId, appealable === 'Yes');

            return interaction.reply({
                embeds: [buildEmbed('warning', 'Staff Blacklisted', `Successfully blacklisted <@${targetUser.id}>.\n**Case ID:** \`${cObj.caseId}\`\n**Reason:** ${reason}\n**Appealable:** ${appealable}`)],
                flags: discord.MessageFlags.Ephemeral
            });
        } catch (err) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to apply staff blacklist role.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (['say', 'warn', 'timeout', 'kick', 'ban', 'time-ban', 'purge', 'case-lookup', 'history', 'chat-history', 'cooldownremove'].includes(commandName)) {
        if (!isMod(member)) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Access Denied', 'You must be a Moderator or Manager to use this command.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'case-lookup') {
        const inputCaseId = options.getString('case_id').trim();
        let foundCase = null;
        for (const cases of modLogsStore.values()) {
            const c = cases.find(x => x.caseId.toLowerCase() === inputCaseId.toLowerCase());
            if (c) {
                foundCase = c;
                break;
            }
        }
        if (!foundCase) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Case Not Found', `No moderation case found with ID \`${inputCaseId}\`.`)], flags: discord.MessageFlags.Ephemeral });
        }
        const caseEmbed = new discord.EmbedBuilder()
            .setTitle(`${BRAND_EMOJI} Case Details [${foundCase.caseId}]`)
            .setColor(foundCase.status === 'Voided' ? 0xE74C3C : 0x0055A5)
            .addFields(
                { name: '👤 Target User', value: `<@${foundCase.userId}> (\`${foundCase.userId}\`)`, inline: true },
                { name: '🛡️ Action', value: foundCase.action, inline: true },
                { name: '🔨 Moderator', value: foundCase.moderator, inline: true },
                { name: '⏱️ Duration', value: foundCase.duration, inline: true },
                { name: '📊 Status', value: foundCase.status, inline: true },
                { name: '📅 Timestamp', value: `<t:${Math.floor(new Date(foundCase.timestamp).getTime() / 1000)}:F>`, inline: false },
                { name: '📝 Reason', value: foundCase.reason, inline: false }
            )
            .setFooter({ text: BOT_FOOTER })
            .setTimestamp();

        const row = new discord.ActionRowBuilder().addComponents(
            new discord.ButtonBuilder().setCustomId(`case_edit_${foundCase.caseId}`).setLabel('Edit Case').setStyle(discord.ButtonStyle.Primary).setEmoji('✏️'),
            new discord.ButtonBuilder().setCustomId(`case_void_${foundCase.caseId}`).setLabel('Void Case').setStyle(discord.ButtonStyle.Danger).setEmoji('🗑️')
        );

        return interaction.reply({ embeds: [caseEmbed], components: [row], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'warn') {
        const target = options.getUser('user');
        const reason = options.getString('reason');
        const cObj = addModLog(target.id, 'Warn', reason, user.tag);
        await notifyUserDm(target, 'Warned', reason, user.tag, null, cObj.caseId, false);
        return interaction.reply({ embeds: [buildEmbed('success', 'User Warned', `Successfully warned <@${target.id}>.\n**Case ID:** \`${cObj.caseId}\`\n**Reason:** ${reason}`)], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'timeout') {
        const target = options.getUser('user');
        const duration = options.getInteger('duration');
        const reason = options.getString('reason');
        try {
            const mem = await guild.members.fetch(target.id);
            await mem.timeout(duration * 60 * 1000, reason);
            const cObj = addModLog(target.id, 'Timeout', reason, user.tag, `${duration} mins`);
            await notifyUserDm(target, 'Timed Out', reason, user.tag, `${duration} minutes`, cObj.caseId);
            return interaction.reply({ embeds: [buildEmbed('success', 'User Timed Out', `Successfully timed out <@${target.id}> for ${duration} minutes.\n**Case ID:** \`${cObj.caseId}\`\n**Reason:** ${reason}`)], flags: discord.MessageFlags.Ephemeral });
        } catch (e) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to timeout user.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'kick') {
        const target = options.getUser('user');
        const reason = options.getString('reason');
        try {
            const cObj = addModLog(target.id, 'Kick', reason, user.tag);
            await notifyUserDm(target, 'Kicked', reason, user.tag, null, cObj.caseId);
            await guild.members.kick(target.id, reason);
            return interaction.reply({ embeds: [buildEmbed('success', 'User Kicked', `Successfully kicked <@${target.id}>.\n**Case ID:** \`${cObj.caseId}\`\n**Reason:** ${reason}`)], flags: discord.MessageFlags.Ephemeral });
        } catch (e) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to kick user.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'ban') {
        const target = options.getUser('user');
        const reason = options.getString('reason');
        try {
            const cObj = addModLog(target.id, 'Ban', reason, user.tag);
            await notifyUserDm(target, 'Banned (Permanent)', reason, user.tag, null, cObj.caseId);
            await guild.members.ban(target.id, { reason });
            return interaction.reply({ embeds: [buildEmbed('success', 'User Banned', `Successfully banned <@${target.id}>.\n**Case ID:** \`${cObj.caseId}\`\n**Reason:** ${reason}`)], flags: discord.MessageFlags.Ephemeral });
        } catch (e) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to ban user.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'time-ban') {
        const target = options.getUser('user');
        const durationStr = options.getString('duration');
        const reason = options.getString('reason');
        try {
            const cObj = addModLog(target.id, 'Time-Ban', reason, user.tag, durationStr);
            await notifyUserDm(target, 'Time-Banned', reason, user.tag, durationStr, cObj.caseId);
            await guild.members.ban(target.id, { reason: `Time-ban (${durationStr}): ${reason}` });
            return interaction.reply({ embeds: [buildEmbed('success', 'User Time-Banned', `Successfully time-banned <@${target.id}> for ${durationStr}.\n**Case ID:** \`${cObj.caseId}\`\n**Reason:** ${reason}`)], flags: discord.MessageFlags.Ephemeral });
        } catch (e) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Error', 'Failed to execute time-ban.')], flags: discord.MessageFlags.Ephemeral });
        }
    }

    if (commandName === 'purge') {
        const targetChannel = options.getChannel('channel');
        const amount = options.getInteger('amount');
        if (!targetChannel.isTextBased()) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Invalid Channel', 'Please select a valid text channel.')], flags: discord.MessageFlags.Ephemeral });
        }
        if (amount < 1 || amount > 100) {
            return interaction.reply({ embeds: [buildEmbed('error', 'Invalid Amount', 'Please provide a number between 1 and 100.')], flags: discord.MessageFlags.Ephemeral });
        }

        await interaction.deferReply({ flags: discord.MessageFlags.Ephemeral });

        try {
            const messages = await targetChannel.messages.fetch({ limit: amount });
            const deleted = await targetChannel.bulkDelete(messages, true);
            
            return interaction.editReply({ embeds: [buildEmbed('success', 'Messages Purged', `Successfully deleted ${deleted.size} messages in <#${targetChannel.id}>.`)] });
        } catch (e) {
            console.error('[PURGE ERROR]', e);
            return interaction.editReply({ embeds: [buildEmbed('error', 'Error', 'Failed to purge messages.')] });
        }
    }

    if (commandName === 'history') {
        const target = options.getUser('user');
        const logs = modLogsStore.get(target.id) || [];
        const logText = logs.length > 0 
            ? logs.map((l) => `**[${l.caseId}]** | **Action:** ${l.action} | **Reason:** ${l.reason} | **Mod:** ${l.moderator} | **Status:** ${l.status}`).join('\n')
            : 'No moderation history found for this user.';
        return interaction.reply({ embeds: [buildEmbed('info', `Moderation History: ${target.tag}`, logText)], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'chat-history') {
        const target = options.getUser('user');
        const history = chatHistoryStore.get(target.id) || [];
        const histText = history.length > 0
            ? history.slice(-15).map(h => `[#${h.channelName}] ${h.content}`).join('\n')
            : 'No recent chat history recorded.';
        return interaction.reply({ embeds: [buildEmbed('info', `Chat History: ${target.tag}`, histText)], flags: discord.MessageFlags.Ephemeral });
    }

    if (commandName === 'serverinfo') {
        const owner = await guild.fetchOwner().catch(() => null);
        const desc = 
`**Owner:** ${owner ? owner.user.tag : 'Unknown'}
**Members:** ${guild.memberCount}
**Roles:** ${guild.roles.cache.size}

**Category Channels:** ${guild.channels.cache.filter(c => c.type === 4).size}
**Text Channels:** ${guild.channels.cache.filter(c => c.type === 0).size}
**Voice Channels:** ${guild.channels.cache.filter(c => c.type === 2).size}
**Boost Count:** ${guild.premiumSubscriptionCount} Boosts (Tier ${guild.premiumTier})

ID: ${guild.id}
Server Created: <t:${Math.floor(guild.createdTimestamp / 1000)}:F>`;

        const row = new discord.ActionRowBuilder().addComponents(
            new discord.ButtonBuilder().setCustomId('view_roles_btn').setLabel('View Roles').setStyle(discord.ButtonStyle.Primary)
        );
        return interaction.reply({ embeds: [buildEmbed('info', `${guild.name}`, desc, [], guild.iconURL(), guild.bannerURL())], components: [row], flags: discord.MessageFlags.Ephemeral });
    }
});

// --- STATUS & BOT SETUP ---
const statusList = [
    { name: 'Supporting Crestbourne Academy | VC', type: discord.ActivityType.Playing },
    { name: 'Moderating Crestbourne Academy | VC', type: discord.ActivityType.Watching },
    { name: 'Crestbourne Academy | VC', type: discord.ActivityType.Playing }
];

client.once('clientReady', async () => {
    console.log(`${BOT_NAME} is online and ready for Crestbourne Academy | VC!`);

    let currentIndex = 0;
    client.user.setActivity(statusList[currentIndex].name, { type: statusList[currentIndex].type });

    setInterval(() => {
        currentIndex = (currentIndex + 1) % statusList.length;
        const currentStatus = statusList[currentIndex];
        client.user.setActivity(currentStatus.name, { type: currentStatus.type });
    }, 5 * 60 * 1000);
});

client.login(process.env.DISCORD_TOKEN);