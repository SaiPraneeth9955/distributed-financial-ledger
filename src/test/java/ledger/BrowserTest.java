package ledger;

import java.time.Duration;
import java.net.URI;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.openqa.selenium.*;
import org.openqa.selenium.chrome.*;
import org.openqa.selenium.support.ui.*;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named="BROWSER_TESTS",matches="true")
class BrowserTest {
    WebDriver browser() throws Exception {
        var options=new ChromeOptions();
        options.addArguments("--headless","--window-size=1440,900");
        if(System.getenv("SELENIUM_URL")!=null)
            return new org.openqa.selenium.remote.RemoteWebDriver(URI.create(System.getenv("SELENIUM_URL")).toURL(),options);
        return new ChromeDriver(options);
    }

    WebDriverWait login(WebDriver driver,String name) {
        var wait=new WebDriverWait(driver,Duration.ofSeconds(15));
        driver.get(System.getenv().getOrDefault("LEDGER_URL","http://localhost:8080/"));
        wait.until(ExpectedConditions.visibilityOfElementLocated(By.name("username"))).sendKeys(name);
        driver.findElement(By.name("password")).sendKeys(System.getenv("DEMO_PASSWORD"));
        driver.findElement(By.cssSelector("form button")).click();
        wait.until(ExpectedConditions.visibilityOfElementLocated(By.cssSelector("tbody tr")));
        return wait;
    }

    @Test void independentSessions() throws Exception {
        WebDriver north=browser(),south=browser();
        try {
            var wait=login(north,"north.controller");
            login(south,"south.auditor");
            assertTrue(south.findElements(By.cssSelector(".primary")).stream().noneMatch(WebElement::isDisplayed));
            wait.until(ExpectedConditions.textToBePresentInElementLocated(By.cssSelector("tbody"),"USD"));
            new Select(north.findElement(By.cssSelector("nav select"))).selectByVisibleText("Reconciliation");
            wait.until(ExpectedConditions.visibilityOfElementLocated(By.cssSelector("tbody button"))).click();
            wait.until(ExpectedConditions.textToBePresentInElementLocated(By.tagName("h1"),"Batch"));
            north.navigate().refresh();
            wait.until(ExpectedConditions.visibilityOfElementLocated(By.cssSelector("tbody tr")));
            assertEquals("Operating cash",north.findElement(By.tagName("h1")).getText());
        } finally {north.quit();south.quit();}
    }
}
