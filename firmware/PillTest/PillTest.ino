// Quick hardware test. EMPTY THE CUPS before moving any servo.
// No buttons needed: type commands below. (Buttons, once added: HOUR = next servo, MINUTE = buzzer + LED, SAVE = all.)
// Serial Monitor (115200):  1-7 = that servo,  a = all,  z = buzzer,  l = LED

#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>

const int servoPins[7] = {23, 13, 19, 27, 26, 25, 33};   // Mon..Sun
const int buttons[3]   = {32, 4, 16};                    // HOUR, MINUTE, SAVE (other leg to 3V3)
const char* btnName[3] = {"HOUR", "MINUTE", "SAVE"};
const int BUZZER_PIN = 18, LED_PIN = 2;
const char* DAY[7] = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};

LiquidCrystal_I2C lcd(0x27, 16, 2);
Servo servo;
int nextServo = 0;
bool wasDown[3] = {false, false, false};

void show(const String& a, const String& b) {
  lcd.clear(); lcd.print(a); lcd.setCursor(0, 1); lcd.print(b);
  Serial.println(a + " | " + b);
}

void testServo(int i) {
  show("Servo " + String(i + 1) + " " + DAY[i], "GPIO " + String(servoPins[i]));
  servo.attach(servoPins[i], 500, 2400);
  servo.write(0);  delay(600);
  servo.write(90); delay(800);
  servo.write(0);  delay(800);
  servo.detach();
}

void testAll() {
  for (int i = 0; i < 7; i++) { testServo(i); delay(700); }
  show("All 7 done", "");
}

void testBuzzer() {
  show("Buzzer", "3 beeps");
  for (int i = 0; i < 3; i++) { digitalWrite(BUZZER_PIN, HIGH); delay(200); digitalWrite(BUZZER_PIN, LOW); delay(200); }
}

void testLed() {
  show("LED", "3 blinks");
  for (int i = 0; i < 3; i++) { digitalWrite(LED_PIN, HIGH); delay(300); digitalWrite(LED_PIN, LOW); delay(300); }
}

void setup() {
  Serial.begin(115200);
  pinMode(BUZZER_PIN, OUTPUT); pinMode(LED_PIN, OUTPUT);
  for (int i = 0; i < 3; i++) pinMode(buttons[i], INPUT_PULLDOWN);
  Wire.begin(21, 22);
  lcd.init(); lcd.backlight();
  show("TEST: empty cups", "Type 1-7 a z l");
}

void loop() {
  for (int i = 0; i < 3; i++) {
    bool down = digitalRead(buttons[i]);
    if (down && !wasDown[i]) {
      Serial.println(String(btnName[i]) + " button OK");
      if (i == 0)      { testServo(nextServo); nextServo = (nextServo + 1) % 7; }
      else if (i == 1) { testBuzzer(); testLed(); }
      else             { testAll(); }
    }
    wasDown[i] = down;
  }

  if (Serial.available()) {
    char c = Serial.read();
    if (c >= '1' && c <= '7') testServo(c - '1');
    else if (c == 'a') testAll();
    else if (c == 'z') testBuzzer();
    else if (c == 'l') testLed();
  }
  delay(30);
}
