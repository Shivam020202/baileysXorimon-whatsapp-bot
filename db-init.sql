-- Database initialization script for WhatsApp Bot
-- Run this script to manually create the database and tables

-- Create database (optional - the bot creates tables automatically)
CREATE DATABASE IF NOT EXISTS whatsapp_bott 
CHARACTER SET utf8mb4 
COLLATE utf8mb4_unicode_ci;

USE whatsapp_bot;

-- Create leads table
CREATE TABLE IF NOT EXISTS leads (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phone_number VARCHAR(20) NOT NULL,
    name VARCHAR(255),
    email VARCHAR(255),
    company VARCHAR(255),
    requirements TEXT,
    budget VARCHAR(255),
    timeline VARCHAR(255),
    orimon_session_id VARCHAR(255),
    conversation_history JSON,
    status ENUM('collecting', 'completed', 'abandoned') DEFAULT 'collecting',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP NULL,
    
    -- Indexes for better performance
    INDEX idx_phone (phone_number),
    INDEX idx_status (status),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Create conversations table
CREATE TABLE IF NOT EXISTS conversations (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phone_number VARCHAR(20) NOT NULL,
    user_message TEXT,
    ai_response TEXT,
    orimon_session_id VARCHAR(255),
    message_timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    -- Indexes for better performance
    INDEX idx_phone (phone_number),
    INDEX idx_session (orimon_session_id),
    INDEX idx_timestamp (message_timestamp)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Optional: Create a view for easy lead analysis
CREATE OR REPLACE VIEW completed_leads AS
SELECT 
    id,
    phone_number,
    name,
    email,
    company,
    requirements,
    budget,
    timeline,
    created_at,
    completed_at,
    TIMESTAMPDIFF(MINUTE, created_at, completed_at) as completion_time_minutes
FROM leads 
WHERE status = 'completed'
ORDER BY completed_at DESC;

-- Show table structure
DESCRIBE leads;
DESCRIBE conversations;

-- Sample queries to view data
-- SELECT * FROM leads ORDER BY created_at DESC LIMIT 10;
-- SELECT * FROM conversations ORDER BY message_timestamp DESC LIMIT 20;
-- SELECT * FROM completed_leads;

SHOW TABLES;